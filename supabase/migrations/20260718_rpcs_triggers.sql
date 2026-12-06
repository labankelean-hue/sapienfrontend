-- RPCs and triggers: purchases, transfers, audit logging, offline enqueue

-- Helper: enqueue offline action
CREATE OR REPLACE FUNCTION public.enqueue_offline_action(
  _device_id text,
  _user_id uuid,
  _action_type text,
  _payload jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  _id uuid;
BEGIN
  INSERT INTO public.offline_queue(device_id,user_id,action_type,payload,status,created_at,updated_at)
  VALUES(_device_id,_user_id,_action_type,_payload,'pending',now(),now()) RETURNING id INTO _id;
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_offline_action(text,uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enqueue_offline_action(text,uuid,text,jsonb) TO authenticated;

-- Process purchase RPC: creates purchase, items, payments, applies stock movements
CREATE OR REPLACE FUNCTION public.process_purchase(
  _supplier_id uuid,
  _store_id uuid,
  _branch_id uuid,
  _invoice_no text,
  _due_date date,
  _items jsonb,   -- [{product_id, quantity, unit_cost, batch_number}]
  _payments jsonb -- [{method, amount, reference}]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _purchase_id uuid;
  _purchase_no text := 'P-' || to_char(now(),'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  _item jsonb;
  _pay jsonb;
  _subtotal numeric := 0;
  _total numeric := 0;
  _paid numeric := 0;
  _branch_for_movement uuid := _branch_id;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT (has_role(_uid,'manager') OR has_role(_uid,'admin') OR has_role(_uid,'super_admin') OR has_role(_uid,'purchaser')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF _items IS NULL OR jsonb_array_length(_items) = 0 THEN RAISE EXCEPTION 'No items'; END IF;

  -- compute subtotal
  FOR _item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _subtotal := _subtotal + COALESCE(((_item->>'quantity')::numeric * (_item->>'unit_cost')::numeric),0);
  END LOOP;
  _total := _subtotal;

  -- payments
  FOR _pay IN SELECT * FROM jsonb_array_elements(COALESCE(_payments,'[]'::jsonb)) LOOP
    _paid := _paid + COALESCE((_pay->>'amount')::numeric,0);
  END LOOP;

  INSERT INTO public.purchases(purchase_no,supplier_id,store_id,branch_id,subtotal,tax,total,amount_paid,balance_due,payment_status,invoice_no,due_date,received_by,created_at)
  VALUES(_purchase_no,_supplier_id,_store_id,_branch_id,_subtotal,0,_total,_paid,GREATEST(_total-_paid,0),CASE WHEN _paid>=_total THEN 'paid'::payment_status WHEN _paid>0 THEN 'partial'::payment_status ELSE 'credit'::payment_status END,_invoice_no,_due_date,_uid,now())
  RETURNING id INTO _purchase_id;

  -- insert items and apply stock movement (use branch mapping if store has branch)
  IF _branch_for_movement IS NULL THEN
    SELECT branch_id INTO _branch_for_movement FROM public.stores WHERE id = _store_id LIMIT 1;
  END IF;

  FOR _item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    INSERT INTO public.purchase_items(purchase_id,product_id,batch_number,quantity,unit_cost,subtotal)
    VALUES(_purchase_id,(_item->>'product_id')::uuid,(_item->>'batch_number'),'0'::numeric) -- placeholder
    ;
    -- update with real values
    UPDATE public.purchase_items SET quantity = (_item->>'quantity')::numeric, unit_cost = (_item->>'unit_cost')::numeric, subtotal = ((_item->>'quantity')::numeric * (_item->>'unit_cost')::numeric)
    WHERE purchase_id = _purchase_id AND product_id = (_item->>'product_id')::uuid;

    INSERT INTO public.stock_movements(transaction_no, movement_type, product_id, batch_number, quantity, unit_cost, from_store_id, branch_id, user_id, approval_status, created_at)
    VALUES(_purchase_no, 'purchase'::movement_type, (_item->>'product_id')::uuid, (_item->>'batch_number'), (_item->>'quantity')::numeric, (_item->>'unit_cost')::numeric, _store_id, _branch_for_movement, _uid, 'approved'::approval_status, now());
  END LOOP;

  -- insert payments
  FOR _pay IN SELECT * FROM jsonb_array_elements(COALESCE(_payments,'[]'::jsonb)) LOOP
    INSERT INTO public.purchase_payments(purchase_id,method,amount,reference,received_by,created_at)
    VALUES(_purchase_id,(_pay->>'method')::payment_method,(_pay->>'amount')::numeric,_pay->>'reference',_uid,now());
  END LOOP;

  RETURN jsonb_build_object('purchase_id',_purchase_id,'purchase_no',_purchase_no,'total',_total,'amount_paid',_paid);
END;
$$;
REVOKE ALL ON FUNCTION public.process_purchase(uuid,uuid,uuid,text,date,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_purchase(uuid,uuid,uuid,text,date,jsonb,jsonb) TO authenticated;

-- Approve transfer
CREATE OR REPLACE FUNCTION public.approve_transfer(_transfer_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  _uid uuid := auth.uid();
  _tno text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.transfers SET status = 'approved', approved_by = _uid WHERE id = _transfer_id AND status = 'draft' RETURNING transfer_no INTO _tno;
  IF _tno IS NULL THEN RAISE EXCEPTION 'Transfer not in draft or not found'; END IF;
  RETURN _tno;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_transfer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_transfer(uuid) TO authenticated;

-- Dispatch transfer
CREATE OR REPLACE FUNCTION public.dispatch_transfer(_transfer_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  _uid uuid := auth.uid();
  _tno text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.transfers SET status = 'dispatched', dispatch_date = now() WHERE id = _transfer_id AND status = 'approved' RETURNING transfer_no INTO _tno;
  IF _tno IS NULL THEN RAISE EXCEPTION 'Transfer not approved or not found'; END IF;
  RETURN _tno;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_transfer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_transfer(uuid) TO authenticated;

-- Receive transfer: apply stock movements and mark received
CREATE OR REPLACE FUNCTION public.receive_transfer(_transfer_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  _uid uuid := auth.uid();
  _t record;
  _item record;
  _branch_from uuid;
  _branch_to uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO _t FROM public.transfers WHERE id = _transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found'; END IF;
  IF _t.status NOT IN ('dispatched','in_transit') THEN RAISE EXCEPTION 'Transfer not dispatched/in_transit'; END IF;

  -- determine branch mapping if stores have branch_id
  SELECT branch_id INTO _branch_from FROM public.stores WHERE id = _t.from_store_id LIMIT 1;
  SELECT branch_id INTO _branch_to FROM public.stores WHERE id = _t.to_store_id LIMIT 1;

  FOR _item IN SELECT * FROM public.transfer_items WHERE transfer_id = _transfer_id LOOP
    -- Create stock movements for the transfer
    INSERT INTO public.stock_movements(transaction_no, movement_type, product_id, batch_number, quantity, unit_cost, from_store_id, to_store_id, branch_id, user_id, approval_status, created_at)
    VALUES(_t.transfer_no, 'store_to_store'::movement_type, _item.product_id, _item.batch_number, _item.quantity, _item.unit_cost, _t.from_store_id, _t.to_store_id, _branch_from, _uid, 'approved'::approval_status, now());
  END LOOP;

  UPDATE public.transfers SET status = 'received', receive_date = now() WHERE id = _transfer_id;

  RETURN jsonb_build_object('transfer_id',_transfer_id,'status','received');
END;
$$;
REVOKE ALL ON FUNCTION public.receive_transfer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_transfer(uuid) TO authenticated;

-- Audit trigger: writes audit_logs on insert/update/delete
CREATE OR REPLACE FUNCTION public.log_table_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  _old jsonb := NULL;
  _new jsonb := NULL;
  _action text := TG_OP;
  _id uuid := NULL;
BEGIN
  IF TG_OP = 'DELETE' THEN
    _old := to_jsonb(OLD);
    _id := COALESCE((OLD).id, NULL);
  ELSIF TG_OP = 'INSERT' THEN
    _new := to_jsonb(NEW);
    _id := COALESCE((NEW).id, NULL);
  ELSIF TG_OP = 'UPDATE' THEN
    _old := to_jsonb(OLD);
    _new := to_jsonb(NEW);
    _id := COALESCE((NEW).id, (OLD).id, NULL);
  END IF;

  INSERT INTO public.audit_logs(source_table, source_id, action, performed_by, device_info, branch_id, old_value, new_value, reason, reference_no, created_at)
  VALUES(TG_TABLE_NAME, _id, _action, auth.uid(), NULL, NULL, _old, _new, NULL, NULL, now());

  RETURN NULL;
END;
$$;

-- Attach audit trigger to key tables
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_purchases') THEN
    CREATE TRIGGER audit_trigger_purchases AFTER INSERT OR UPDATE OR DELETE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_purchase_items') THEN
    CREATE TRIGGER audit_trigger_purchase_items AFTER INSERT OR UPDATE OR DELETE ON public.purchase_items FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_transfers') THEN
    CREATE TRIGGER audit_trigger_transfers AFTER INSERT OR UPDATE OR DELETE ON public.transfers FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_transfer_items') THEN
    CREATE TRIGGER audit_trigger_transfer_items AFTER INSERT OR UPDATE OR DELETE ON public.transfer_items FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_expenses') THEN
    CREATE TRIGGER audit_trigger_expenses AFTER INSERT OR UPDATE OR DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_trigger_suppliers') THEN
    CREATE TRIGGER audit_trigger_suppliers AFTER INSERT OR UPDATE OR DELETE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
  END IF;
END $$;
