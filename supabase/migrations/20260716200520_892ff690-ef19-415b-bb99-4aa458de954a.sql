
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_method' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.payment_method AS ENUM ('cash','mpesa','card','bank_transfer','credit','other');
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.payment_status AS ENUM ('paid','partial','credit','void');
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'sale_type' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.sale_type AS ENUM ('cash','credit');
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'shift_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.shift_status AS ENUM ('open','closed');
  END IF;
END $$;

-- ================= customers =================
CREATE TABLE public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  email text,
  address text,
  credit_limit numeric(12,2) NOT NULL DEFAULT 0,
  current_balance numeric(12,2) NOT NULL DEFAULT 0,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_customers_name ON public.customers(name);
CREATE INDEX idx_customers_phone ON public.customers(phone);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated;
GRANT ALL ON public.customers TO service_role;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View customers" ON public.customers FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff create customers" ON public.customers FOR INSERT TO authenticated
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'cashier'));
CREATE POLICY "Managers manage customers" ON public.customers FOR UPDATE TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE POLICY "Admins delete customers" ON public.customers FOR DELETE TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));
CREATE TRIGGER trg_customers_updated BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ================= shifts =================
CREATE TABLE public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cashier_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  status shift_status NOT NULL DEFAULT 'open',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  opening_cash numeric(12,2) NOT NULL DEFAULT 0,
  closing_cash numeric(12,2),
  expected_cash numeric(12,2) NOT NULL DEFAULT 0,
  total_sales numeric(12,2) NOT NULL DEFAULT 0,
  total_cash numeric(12,2) NOT NULL DEFAULT 0,
  total_mpesa numeric(12,2) NOT NULL DEFAULT 0,
  total_card numeric(12,2) NOT NULL DEFAULT 0,
  total_credit numeric(12,2) NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_shifts_cashier ON public.shifts(cashier_id);
CREATE INDEX idx_shifts_status ON public.shifts(status);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shifts TO authenticated;
GRANT ALL ON public.shifts TO service_role;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View shifts" ON public.shifts FOR SELECT TO authenticated USING (true);
CREATE POLICY "Cashier own shifts" ON public.shifts FOR ALL TO authenticated
  USING (cashier_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (cashier_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_shifts_updated BEFORE UPDATE ON public.shifts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ================= sales =================
CREATE TABLE public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  cashier_id uuid NOT NULL REFERENCES auth.users(id),
  shift_id uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  subtotal numeric(12,2) NOT NULL DEFAULT 0,
  discount numeric(12,2) NOT NULL DEFAULT 0,
  tax numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  amount_paid numeric(12,2) NOT NULL DEFAULT 0,
  balance_due numeric(12,2) NOT NULL DEFAULT 0,
  sale_type sale_type NOT NULL DEFAULT 'cash',
  payment_status payment_status NOT NULL DEFAULT 'paid',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sales_created ON public.sales(created_at DESC);
CREATE INDEX idx_sales_customer ON public.sales(customer_id);
CREATE INDEX idx_sales_shift ON public.sales(shift_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales TO authenticated;
GRANT ALL ON public.sales TO service_role;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View sales" ON public.sales FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff create sales" ON public.sales FOR INSERT TO authenticated
  WITH CHECK (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));
CREATE POLICY "Managers edit sales" ON public.sales FOR UPDATE TO authenticated
  USING (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= sale_items =================
CREATE TABLE public.sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id),
  product_name text NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  cost_price numeric(12,2) NOT NULL DEFAULT 0,
  subtotal numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sale_items_sale ON public.sale_items(sale_id);
CREATE INDEX idx_sale_items_product ON public.sale_items(product_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sale_items TO authenticated;
GRANT ALL ON public.sale_items TO service_role;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View sale items" ON public.sale_items FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff manage sale items" ON public.sale_items FOR ALL TO authenticated
  USING (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= payments =================
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid REFERENCES public.sales(id) ON DELETE CASCADE,
  method payment_method NOT NULL,
  amount numeric(12,2) NOT NULL,
  reference text,
  mpesa_status text,
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_payments_sale ON public.payments(sale_id);
CREATE INDEX idx_payments_method ON public.payments(method);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT ALL ON public.payments TO service_role;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View payments" ON public.payments FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff create payments" ON public.payments FOR INSERT TO authenticated
  WITH CHECK (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));
CREATE POLICY "Managers edit payments" ON public.payments FOR UPDATE TO authenticated
  USING (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= credit_payments (customer repayments) =================
CREATE TABLE public.credit_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL,
  method payment_method NOT NULL DEFAULT 'cash',
  reference text,
  notes text,
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_credit_pay_customer ON public.credit_payments(customer_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.credit_payments TO authenticated;
GRANT ALL ON public.credit_payments TO service_role;
ALTER TABLE public.credit_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View credit pay" ON public.credit_payments FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff record credit pay" ON public.credit_payments FOR INSERT TO authenticated
  WITH CHECK (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= process_sale RPC =================
CREATE OR REPLACE FUNCTION public.process_sale(
  _branch_id uuid,
  _shift_id uuid,
  _customer_id uuid,
  _sale_type sale_type,
  _discount numeric,
  _tax numeric,
  _notes text,
  _items jsonb,       -- [{product_id, quantity, unit_price, cost_price}]
  _payments jsonb     -- [{method, amount, reference}]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _receipt text;
  _sale_id uuid;
  _subtotal numeric := 0;
  _total numeric := 0;
  _paid numeric := 0;
  _balance numeric := 0;
  _status payment_status;
  _item jsonb;
  _pay jsonb;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT (has_role(_uid,'cashier') OR has_role(_uid,'manager') OR has_role(_uid,'admin') OR has_role(_uid,'super_admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF _items IS NULL OR jsonb_array_length(_items) = 0 THEN RAISE EXCEPTION 'No items'; END IF;
  IF _sale_type = 'credit' AND _customer_id IS NULL THEN RAISE EXCEPTION 'Credit sale requires a customer'; END IF;

  -- Subtotal
  FOR _item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _subtotal := _subtotal + (COALESCE((_item->>'quantity')::numeric,0) * COALESCE((_item->>'unit_price')::numeric,0));
  END LOOP;
  _total := _subtotal - COALESCE(_discount,0) + COALESCE(_tax,0);

  FOR _pay IN SELECT * FROM jsonb_array_elements(COALESCE(_payments,'[]'::jsonb)) LOOP
    _paid := _paid + COALESCE((_pay->>'amount')::numeric,0);
  END LOOP;
  _balance := GREATEST(_total - _paid, 0);

  IF _sale_type = 'credit' THEN
    _status := CASE WHEN _paid <= 0 THEN 'credit'
                    WHEN _paid < _total THEN 'partial'
                    ELSE 'paid' END;
  ELSE
    IF _paid < _total THEN RAISE EXCEPTION 'Cash sale not fully paid'; END IF;
    _status := 'paid';
  END IF;

  _receipt := 'R-' || to_char(now(),'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));

  INSERT INTO sales(receipt_no,branch_id,cashier_id,shift_id,customer_id,subtotal,discount,tax,total,amount_paid,balance_due,sale_type,payment_status,notes)
  VALUES(_receipt,_branch_id,_uid,_shift_id,_customer_id,_subtotal,COALESCE(_discount,0),COALESCE(_tax,0),_total,_paid,_balance,_sale_type,_status,_notes)
  RETURNING id INTO _sale_id;

  -- items + stock
  FOR _item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    INSERT INTO sale_items(sale_id,product_id,product_name,quantity,unit_price,cost_price,subtotal)
    VALUES(
      _sale_id,
      (_item->>'product_id')::uuid,
      COALESCE(_item->>'product_name',''),
      (_item->>'quantity')::numeric,
      (_item->>'unit_price')::numeric,
      COALESCE((_item->>'cost_price')::numeric,0),
      (_item->>'quantity')::numeric * (_item->>'unit_price')::numeric
    );
    PERFORM apply_stock_movement(
      (_item->>'product_id')::uuid,
      _branch_id,
      'sale'::stock_movement_type,
      (_item->>'quantity')::numeric,
      COALESCE((_item->>'cost_price')::numeric,0),
      _receipt,
      NULL
    );
  END LOOP;

  -- payments
  FOR _pay IN SELECT * FROM jsonb_array_elements(COALESCE(_payments,'[]'::jsonb)) LOOP
    INSERT INTO payments(sale_id,method,amount,reference,mpesa_status,received_by)
    VALUES(
      _sale_id,
      (_pay->>'method')::payment_method,
      (_pay->>'amount')::numeric,
      _pay->>'reference',
      CASE WHEN (_pay->>'method') = 'mpesa' THEN COALESCE(_pay->>'mpesa_status','stubbed') ELSE NULL END,
      _uid
    );
  END LOOP;

  -- customer balance for credit portion
  IF _sale_type = 'credit' AND _balance > 0 AND _customer_id IS NOT NULL THEN
    UPDATE customers SET current_balance = current_balance + _balance WHERE id = _customer_id;
  END IF;

  -- update shift totals
  IF _shift_id IS NOT NULL THEN
    UPDATE shifts s SET
      total_sales = total_sales + _total,
      total_cash = total_cash + COALESCE((SELECT sum(amount) FROM payments WHERE sale_id=_sale_id AND method='cash'),0),
      total_mpesa = total_mpesa + COALESCE((SELECT sum(amount) FROM payments WHERE sale_id=_sale_id AND method='mpesa'),0),
      total_card = total_card + COALESCE((SELECT sum(amount) FROM payments WHERE sale_id=_sale_id AND method='card'),0),
      total_credit = total_credit + _balance,
      expected_cash = expected_cash + COALESCE((SELECT sum(amount) FROM payments WHERE sale_id=_sale_id AND method='cash'),0)
    WHERE s.id = _shift_id;
  END IF;

  RETURN jsonb_build_object('sale_id',_sale_id,'receipt_no',_receipt,'total',_total,'balance_due',_balance);
END;
$$;

REVOKE ALL ON FUNCTION public.process_sale(uuid,uuid,uuid,sale_type,numeric,numeric,text,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_sale(uuid,uuid,uuid,sale_type,numeric,numeric,text,jsonb,jsonb) TO authenticated;

-- ================= record_credit_payment RPC =================
CREATE OR REPLACE FUNCTION public.record_credit_payment(
  _customer_id uuid,
  _sale_id uuid,
  _amount numeric,
  _method payment_method,
  _reference text,
  _notes text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _pay_id uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT (has_role(_uid,'cashier') OR has_role(_uid,'manager') OR has_role(_uid,'admin') OR has_role(_uid,'super_admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF _amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;

  INSERT INTO credit_payments(customer_id,sale_id,amount,method,reference,notes,received_by)
  VALUES (_customer_id,_sale_id,_amount,_method,_reference,_notes,_uid)
  RETURNING id INTO _pay_id;

  UPDATE customers SET current_balance = GREATEST(current_balance - _amount, 0) WHERE id = _customer_id;

  IF _sale_id IS NOT NULL THEN
    UPDATE sales SET
      amount_paid = amount_paid + _amount,
      balance_due = GREATEST(balance_due - _amount, 0),
      payment_status = CASE WHEN GREATEST(balance_due - _amount,0) <= 0 THEN 'paid'::payment_status ELSE 'partial'::payment_status END
    WHERE id = _sale_id;
  END IF;

  RETURN _pay_id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_credit_payment(uuid,uuid,numeric,payment_method,text,text) FROM PUBLIC, anon;

-- Seed a couple customers
INSERT INTO public.customers(name,phone,email,credit_limit) VALUES
  ('Walk-in Customer',NULL,NULL,0),
  ('Kamau Farm','+254712345678','kamau@example.com',20000),
  ('Green Acres Ltd','+254798765432','info@greenacres.co.ke',50000)
ON CONFLICT DO NOTHING;
