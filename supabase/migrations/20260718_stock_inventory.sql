-- Stock inventory table and supporting structures
-- This ensures accurate real-time inventory tracking for dashboard and queries

-- ================= STOCK INVENTORY (Real-time cache) =================
CREATE TABLE IF NOT EXISTS public.stock_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  batch_number text,
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  unit_cost numeric(12,4) NOT NULL DEFAULT 0,
  reorder_level numeric(14,3) DEFAULT 0,
  reorder_quantity numeric(14,3) DEFAULT 0,
  last_counted date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(store_id, product_id, batch_number)
);

CREATE INDEX IF NOT EXISTS idx_stock_inventory_store ON public.stock_inventory(store_id);
CREATE INDEX IF NOT EXISTS idx_stock_inventory_product ON public.stock_inventory(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_inventory_low_stock ON public.stock_inventory(store_id, quantity) 
  WHERE quantity <= reorder_level;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.stock_inventory TO authenticated;
GRANT ALL ON public.stock_inventory TO service_role;

ALTER TABLE public.stock_inventory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "View inventory" ON public.stock_inventory;
CREATE POLICY "View inventory" ON public.stock_inventory FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Manage inventory" ON public.stock_inventory;
CREATE POLICY "Manage inventory" ON public.stock_inventory FOR ALL TO authenticated
  USING (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

DROP TRIGGER IF EXISTS trg_stock_inventory_updated ON public.stock_inventory;
CREATE TRIGGER trg_stock_inventory_updated BEFORE UPDATE ON public.stock_inventory 
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ================= LOW STOCK ALERT VIEW =================
CREATE OR REPLACE VIEW public.low_stock_alert AS
SELECT 
  s.id,
  s.name as store_name,
  p.id,
  p.name as product_name,
  p.code as product_code,
  si.quantity as current_stock,
  si.reorder_level,
  si.reorder_quantity,
  (si.reorder_level - si.quantity) as units_to_order,
  si.updated_at
FROM public.stock_inventory si
LEFT JOIN public.stores s ON s.id = si.store_id
LEFT JOIN public.products p ON p.id = si.product_id
WHERE si.quantity <= si.reorder_level
  AND si.quantity > 0
ORDER BY s.name, p.name;

-- ================= OUT OF STOCK ALERT VIEW =================
CREATE OR REPLACE VIEW public.out_of_stock_alert AS
SELECT 
  s.id,
  s.name as store_name,
  p.id,
  p.name as product_name,
  p.code as product_code,
  si.reorder_quantity,
  si.updated_at
FROM public.stock_inventory si
LEFT JOIN public.stores s ON s.id = si.store_id
LEFT JOIN public.products p ON p.id = si.product_id
WHERE si.quantity = 0
ORDER BY s.name, p.name;

-- ================= STOCK ADJUSTMENT FUNCTION =================
CREATE OR REPLACE FUNCTION public.adjust_stock(
  _store_id uuid,
  _product_id uuid,
  _quantity_change numeric,
  _reason text,
  _batch_number text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _old_qty numeric;
  _new_qty numeric;
  _movement_id uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  
  -- Update inventory
  UPDATE public.stock_inventory 
  SET quantity = quantity + _quantity_change,
      updated_at = now()
  WHERE store_id = _store_id 
    AND product_id = _product_id
    AND (batch_number = _batch_number OR (_batch_number IS NULL AND batch_number IS NULL))
  RETURNING quantity INTO _new_qty;

  IF NOT FOUND THEN
    INSERT INTO public.stock_inventory (store_id, product_id, batch_number, quantity, unit_cost)
    VALUES (_store_id, _product_id, _batch_number, _quantity_change, 0)
    RETURNING quantity INTO _new_qty;
  END IF;

  -- Create stock movement record
  INSERT INTO public.stock_movements (
    transaction_no,
    movement_type,
    product_id,
    batch_number,
    quantity,
    from_store_id,
    branch_id,
    user_id,
    reason,
    approval_status,
    created_at
  ) VALUES (
    'ADJ-' || to_char(now(),'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)),
    'adjustment'::movement_type,
    _product_id,
    _batch_number,
    ABS(_quantity_change),
    _store_id,
    (SELECT branch_id FROM public.stores WHERE id = _store_id),
    _uid,
    _reason,
    'pending'::approval_status,
    now()
  ) RETURNING id INTO _movement_id;

  RETURN jsonb_build_object(
    'success', true,
    'new_quantity', _new_qty,
    'movement_id', _movement_id,
    'message', 'Stock adjusted'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_stock(uuid,uuid,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock(uuid,uuid,numeric,text,text) TO authenticated;

-- ================= STOCK TRANSFER FUNCTION =================
CREATE OR REPLACE FUNCTION public.transfer_stock(
  _from_store_id uuid,
  _to_store_id uuid,
  _product_id uuid,
  _quantity numeric,
  _batch_number text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _transfer_no text;
  _movement_no text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT (has_role(_uid,'manager') OR has_role(_uid,'admin') OR has_role(_uid,'super_admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Deduct from source store
  UPDATE public.stock_inventory 
  SET quantity = quantity - _quantity, updated_at = now()
  WHERE store_id = _from_store_id 
    AND product_id = _product_id
    AND (batch_number = _batch_number OR (_batch_number IS NULL AND batch_number IS NULL));

  -- Add to destination store
  UPDATE public.stock_inventory 
  SET quantity = quantity + _quantity, updated_at = now()
  WHERE store_id = _to_store_id 
    AND product_id = _product_id
    AND (batch_number = _batch_number OR (_batch_number IS NULL AND batch_number IS NULL));

  IF NOT FOUND THEN
    INSERT INTO public.stock_inventory (store_id, product_id, batch_number, quantity, unit_cost)
    VALUES (_to_store_id, _product_id, _batch_number, _quantity, 0);
  END IF;

  -- Create movement record
  _movement_no := 'TRANSFER-' || to_char(now(),'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  INSERT INTO public.stock_movements (
    transaction_no,
    movement_type,
    product_id,
    batch_number,
    quantity,
    from_store_id,
    to_store_id,
    user_id,
    approval_status,
    created_at
  ) VALUES (
    _movement_no,
    'store_to_store'::movement_type,
    _product_id,
    _batch_number,
    _quantity,
    _from_store_id,
    _to_store_id,
    _uid,
    'pending'::approval_status,
    now()
  );

  RETURN jsonb_build_object(
    'success', true,
    'movement_no', _movement_no,
    'message', 'Stock transferred'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_stock(uuid,uuid,uuid,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid,uuid,uuid,numeric,text) TO authenticated;

-- ================= CREATE INDEXES FOR DASHBOARD PERFORMANCE =================
CREATE INDEX IF NOT EXISTS idx_purchases_supplier_created ON public.purchases(supplier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_date_branch ON public.expenses(created_at DESC, branch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_approval ON public.expenses(approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_status_created ON public.transfers(status, created_at DESC);

-- Grant view permissions
DO $$
DECLARE
  v_view text;
BEGIN
  FOR v_view IN 
    SELECT tablename FROM pg_tables 
    WHERE schemaname = 'public' 
    AND tablename IN ('low_stock_alert', 'out_of_stock_alert')
  LOOP
    EXECUTE 'GRANT SELECT ON public.' || v_view || ' TO authenticated';
    EXECUTE 'GRANT SELECT ON public.' || v_view || ' TO service_role';
  END LOOP;
END $$;
