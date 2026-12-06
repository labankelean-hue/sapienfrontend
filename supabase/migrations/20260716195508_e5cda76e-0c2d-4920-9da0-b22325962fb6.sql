
REVOKE ALL ON FUNCTION public.apply_stock_movement(uuid,uuid,stock_movement_type,numeric,numeric,text,text) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.apply_stock_movement(
  _product_id uuid,
  _branch_id uuid,
  _movement_type stock_movement_type,
  _quantity numeric,
  _unit_cost numeric DEFAULT NULL,
  _reference text DEFAULT NULL,
  _notes text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _delta numeric;
  _movement_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'manager')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF _movement_type = 'adjustment' THEN
    _delta := _quantity;
  ELSIF _movement_type IN ('purchase','return','transfer_in','opening') THEN
    _delta := _quantity;
  ELSE
    _delta := -_quantity;
  END IF;

  INSERT INTO public.stock_movements(product_id,branch_id,movement_type,quantity,unit_cost,reference,notes,performed_by)
  VALUES (_product_id,_branch_id,_movement_type,_quantity,_unit_cost,_reference,_notes,auth.uid())
  RETURNING id INTO _movement_id;

  INSERT INTO public.product_stock(product_id,branch_id,quantity)
  VALUES (_product_id,_branch_id,_delta)
  ON CONFLICT (product_id,branch_id)
  DO UPDATE SET quantity = public.product_stock.quantity + _delta, updated_at = now();

  RETURN _movement_id;
END;
$$;
