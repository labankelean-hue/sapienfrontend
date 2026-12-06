CREATE TYPE delivery_status AS ENUM ('pending','assigned','in_transit','delivered','failed','cancelled');

CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plate_no text NOT NULL UNIQUE,
  model text,
  capacity_kg numeric,
  assigned_driver uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicles TO authenticated;
GRANT ALL ON public.vehicles TO service_role;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "vehicles_read_auth" ON public.vehicles FOR SELECT TO authenticated USING (true);
CREATE POLICY "vehicles_write_admin" ON public.vehicles FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER vehicles_updated_at BEFORE UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  distributor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  driver_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  status delivery_status NOT NULL DEFAULT 'pending',
  delivery_address text,
  contact_phone text,
  scheduled_for timestamptz,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  amount_due numeric NOT NULL DEFAULT 0,
  amount_collected numeric NOT NULL DEFAULT 0,
  pod_signer text,
  pod_notes text,
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_deliveries_status ON public.deliveries(status);
CREATE INDEX idx_deliveries_driver ON public.deliveries(driver_id);
CREATE INDEX idx_deliveries_distributor ON public.deliveries(distributor_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deliveries TO authenticated;
GRANT ALL ON public.deliveries TO service_role;
ALTER TABLE public.deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deliveries_read_auth" ON public.deliveries FOR SELECT TO authenticated USING (true);
CREATE POLICY "deliveries_write_admin" ON public.deliveries FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'distributor'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'distributor'));
CREATE POLICY "deliveries_driver_update_own" ON public.deliveries FOR UPDATE TO authenticated
  USING (driver_id = auth.uid())
  WITH CHECK (driver_id = auth.uid());
CREATE TRIGGER deliveries_updated_at BEFORE UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  start_odometer numeric,
  end_odometer numeric,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trips TO authenticated;
GRANT ALL ON public.trips TO service_role;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY "trips_read_auth" ON public.trips FOR SELECT TO authenticated USING (true);
CREATE POLICY "trips_driver_own" ON public.trips FOR ALL TO authenticated
  USING (driver_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (driver_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trips_updated_at BEFORE UPDATE ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.complete_delivery(
  _delivery_id uuid,
  _pod_signer text,
  _pod_notes text,
  _amount_collected numeric,
  _payment_method payment_method
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _d record;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO _d FROM deliveries WHERE id = _delivery_id;
  IF _d IS NULL THEN RAISE EXCEPTION 'Delivery not found'; END IF;
  IF NOT (_d.driver_id = _uid OR _d.distributor_id = _uid
       OR has_role(_uid,'admin') OR has_role(_uid,'super_admin') OR has_role(_uid,'manager')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  UPDATE deliveries SET
    status = 'delivered',
    delivered_at = now(),
    pod_signer = _pod_signer,
    pod_notes = _pod_notes,
    amount_collected = COALESCE(_amount_collected,0)
  WHERE id = _delivery_id;
  IF COALESCE(_amount_collected,0) > 0 AND _d.customer_id IS NOT NULL THEN
    PERFORM record_credit_payment(
      _d.customer_id, _d.sale_id, _amount_collected, _payment_method,
      'DEL-' || substr(_delivery_id::text,1,8), _pod_notes
    );
  END IF;
END;
$$;