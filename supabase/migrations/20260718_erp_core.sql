-- ERP core migration: stores, stock movements, transfers, suppliers, purchases, expenses, audit, offline queue

-- Create ENUM types
CREATE TYPE IF NOT EXISTS public.movement_type AS ENUM (
  'purchase','sale','return_to_supplier','customer_return','adjustment','damaged','expired',
  'store_to_shop','store_to_branch','branch_to_branch','branch_to_store','shop_to_store',
  'internal_consumption','sample','donation','inventory_count'
);
CREATE TYPE IF NOT EXISTS public.transfer_status AS ENUM ('draft','approved','dispatched','in_transit','received','cancelled');
CREATE TYPE IF NOT EXISTS public.approval_status AS ENUM ('pending','approved','rejected');
CREATE TYPE IF NOT EXISTS public.payment_status AS ENUM ('paid','partial','credit','pending','overdue');
CREATE TYPE IF NOT EXISTS public.payment_method AS ENUM ('cash','cheque','mpesa','bank_transfer','credit','bank_deposit','card');

-- ================= stores (warehouses / shops / branch stores) =================
CREATE TABLE IF NOT EXISTS public.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text UNIQUE,
  type text NOT NULL, -- e.g. Main Warehouse, Regional Warehouse, Branch Store
  branch_id uuid,
  manager uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  phone text,
  email text,
  address text,
  capacity bigint DEFAULT 0,
  status text DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stores_code ON public.stores(code);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stores TO authenticated;
GRANT ALL ON public.stores TO service_role;
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View stores" ON public.stores FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage stores" ON public.stores FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= stock_movements =================
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_no text NOT NULL UNIQUE,
  movement_type movement_type NOT NULL,
  product_id uuid,
  batch_number text,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,4) DEFAULT 0,
  from_store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  to_store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  branch_id uuid,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  device_info jsonb,
  reason text,
  notes text,
  approval_status approval_status DEFAULT 'pending',
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON public.stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_tx ON public.stock_movements(transaction_no);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stock_movements TO authenticated;
GRANT ALL ON public.stock_movements TO service_role;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View stock movements" ON public.stock_movements FOR SELECT TO authenticated USING (true);
CREATE POLICY "Create stock movements" ON public.stock_movements FOR INSERT TO authenticated
  WITH CHECK (has_role(auth.uid(),'cashier') OR has_role(auth.uid(),'manager') OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- ================= transfers =================
CREATE TABLE IF NOT EXISTS public.transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_no text NOT NULL UNIQUE,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  driver text,
  vehicle text,
  from_store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  to_store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  dispatch_date timestamptz,
  receive_date timestamptz,
  status transfer_status NOT NULL DEFAULT 'draft',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_transfers_no ON public.transfers(transfer_no);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transfers TO authenticated;
GRANT ALL ON public.transfers TO service_role;
ALTER TABLE public.transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View transfers" ON public.transfers FOR SELECT TO authenticated USING (true);

-- transfer_items linking transfers to products and quantities
CREATE TABLE IF NOT EXISTS public.transfer_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.transfers(id) ON DELETE CASCADE,
  product_id uuid,
  batch_number text,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,4) DEFAULT 0
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transfer_items TO authenticated;
GRANT ALL ON public.transfer_items TO service_role;

-- ================= suppliers =================
CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text UNIQUE,
  contact_person text,
  phone text,
  phone_alt text,
  email text,
  website text,
  kra_pin text,
  registration_no text,
  bank_details jsonb,
  payment_terms text,
  credit_limit numeric(14,2) DEFAULT 0,
  payment_period int DEFAULT 0,
  due_days int DEFAULT 0,
  address text,
  notes text,
  status text DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_suppliers_name ON public.suppliers(name);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.suppliers TO authenticated;
GRANT ALL ON public.suppliers TO service_role;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View suppliers" ON public.suppliers FOR SELECT TO authenticated USING (true);

-- ================= purchases =================
CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_no text NOT NULL UNIQUE,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  branch_id uuid,
  subtotal numeric(12,2) DEFAULT 0,
  tax numeric(12,2) DEFAULT 0,
  total numeric(12,2) DEFAULT 0,
  amount_paid numeric(12,2) DEFAULT 0,
  balance_due numeric(12,2) DEFAULT 0,
  payment_status payment_status DEFAULT 'paid',
  invoice_no text,
  due_date date,
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON public.purchases(supplier_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchases TO authenticated;
GRANT ALL ON public.purchases TO service_role;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View purchases" ON public.purchases FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  product_id uuid,
  batch_number text,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,4) NOT NULL,
  subtotal numeric(12,2) NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchase_items TO authenticated;
GRANT ALL ON public.purchase_items TO service_role;

CREATE TABLE IF NOT EXISTS public.purchase_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid REFERENCES public.purchases(id) ON DELETE CASCADE,
  method payment_method NOT NULL,
  amount numeric(12,2) NOT NULL,
  reference text,
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchase_payments TO authenticated;
GRANT ALL ON public.purchase_payments TO service_role;

-- ================= supplier ledger (materialized view suggestion)
CREATE MATERIALIZED VIEW IF NOT EXISTS public.supplier_ledgers AS
SELECT s.id as supplier_id, s.name as supplier_name, p.id as purchase_id, p.purchase_no, p.created_at as purchase_date,
  p.total, p.amount_paid, p.balance_due
FROM public.suppliers s
LEFT JOIN public.purchases p ON p.supplier_id = s.id;

-- ================= expenses =================
CREATE TABLE IF NOT EXISTS public.expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text
);
CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_no text NOT NULL UNIQUE,
  category_id uuid REFERENCES public.expense_categories(id) ON DELETE SET NULL,
  description text,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  branch_id uuid,
  store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL,
  payment_method payment_method,
  paid_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expense_date date NOT NULL DEFAULT now(),
  receipt_ref text,
  attachments jsonb,
  recurring boolean DEFAULT false,
  recurrence jsonb,
  approval_status approval_status DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
GRANT ALL ON public.expenses TO service_role;

-- ================= audit_logs =================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_table text NOT NULL,
  source_id uuid,
  action text NOT NULL,
  performed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  device_info jsonb,
  branch_id uuid,
  old_value jsonb,
  new_value jsonb,
  reason text,
  reference_no text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_source ON public.audit_logs(source_table, source_id);
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;

-- ================= offline_sync queue =================
CREATE TABLE IF NOT EXISTS public.offline_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id text,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action_type text NOT NULL,
  payload jsonb NOT NULL,
  status text DEFAULT 'pending', -- pending, syncing, synced, failed
  attempts int DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_offline_queue_status ON public.offline_queue(status);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.offline_queue TO authenticated;
GRANT ALL ON public.offline_queue TO service_role;
ALTER TABLE public.offline_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own offline queue" ON public.offline_queue FOR ALL TO authenticated
  USING (user_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'))
  WITH CHECK (user_id = auth.uid() OR has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin'));

-- Notes: Further wiring required: triggers to insert audit_logs on changes, functions to apply stock movements and update store inventory, views for supplier ledger/reporting, and materialized views or scheduled refreshes for heavy reports.
