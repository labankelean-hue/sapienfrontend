-- Dashboard views for Store, Supplier, and Expenses modules
-- Includes analytics, summaries, and reporting queries
-- NOTE: These views depend on tables from 20260718_erp_core.sql and 20260718_stock_inventory.sql

DO $$ BEGIN
  -- Verify base tables exist before creating views
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='stock_movements') THEN
    RAISE EXCEPTION 'stock_movements table does not exist. Run 20260718_erp_core.sql first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='stores') THEN
    RAISE EXCEPTION 'stores table does not exist. Run 20260718_erp_core.sql first';
  END IF;
END $$;

-- ================= STORE DASHBOARD VIEWS =================

-- Store inventory summary: total stock, value, movement
CREATE OR REPLACE VIEW public.store_inventory_summary AS
SELECT 
  s.id,
  s.name as store_name,
  s.code as store_code,
  s.type as store_type,
  COUNT(DISTINCT si.product_id) as product_count,
  COALESCE(SUM(si.quantity), 0) as total_quantity,
  COALESCE(SUM(si.quantity * si.unit_cost), 0) as inventory_value,
  s.capacity,
  ROUND(100.0 * COALESCE(SUM(si.quantity), 0) / NULLIF(s.capacity, 0), 2) as capacity_percent,
  MAX(si.updated_at) as last_stock_update,
  s.created_at
FROM public.stores s
LEFT JOIN public.stock_inventory si ON si.store_id = s.id
GROUP BY s.id, s.name, s.code, s.type, s.capacity, s.created_at;

-- Recent store movements (for dashboard activity feed)
CREATE OR REPLACE VIEW public.store_recent_movements AS
SELECT 
  sm.id,
  sm.transaction_no,
  sm.movement_type,
  sm.product_id,
  p.name as product_name,
  sm.quantity,
  sm.unit_cost,
  s_from.name as from_store,
  s_to.name as to_store,
  sm.branch_id,
  u.email as user_email,
  sm.approval_status,
  sm.created_at
FROM public.stock_movements sm
LEFT JOIN public.products p ON p.id = sm.product_id
LEFT JOIN public.stores s_from ON s_from.id = sm.from_store_id
LEFT JOIN public.stores s_to ON s_to.id = sm.to_store_id
LEFT JOIN auth.users u ON u.id = sm.user_id
ORDER BY sm.created_at DESC
LIMIT 100;

-- Store transfer status summary
CREATE OR REPLACE VIEW public.store_transfer_summary AS
SELECT 
  s_from.id as from_store_id,
  s_from.name as from_store,
  s_to.id as to_store_id,
  s_to.name as to_store,
  COUNT(*) as total_transfers,
  COUNT(*) FILTER (WHERE t.status = 'draft') as draft_transfers,
  COUNT(*) FILTER (WHERE t.status = 'approved') as approved_transfers,
  COUNT(*) FILTER (WHERE t.status = 'in_transit') as in_transit_transfers,
  COUNT(*) FILTER (WHERE t.status = 'received') as received_transfers,
  SUM(ti.quantity) as total_items
FROM public.transfers t
LEFT JOIN public.stores s_from ON s_from.id = t.from_store_id
LEFT JOIN public.stores s_to ON s_to.id = t.to_store_id
LEFT JOIN public.transfer_items ti ON ti.transfer_id = t.id
GROUP BY s_from.id, s_from.name, s_to.id, s_to.name;

-- ================= SUPPLIER DASHBOARD VIEWS =================

-- Supplier performance summary
CREATE OR REPLACE VIEW public.supplier_performance_summary AS
SELECT 
  s.id,
  s.name as supplier_name,
  s.code as supplier_code,
  s.contact_person,
  s.phone,
  s.email,
  COUNT(DISTINCT p.id) as total_purchases,
  COUNT(DISTINCT p.id) FILTER (WHERE p.created_at >= now() - interval '30 days') as purchases_last_30d,
  COALESCE(SUM(p.total), 0) as total_spent,
  COALESCE(SUM(p.total) FILTER (WHERE p.created_at >= now() - interval '30 days'), 0) as spent_last_30d,
  COALESCE(SUM(p.balance_due), 0) as total_outstanding,
  s.credit_limit,
  ROUND(100.0 * COALESCE(SUM(p.balance_due), 0) / NULLIF(s.credit_limit, 0), 2) as credit_utilization_percent,
  s.status,
  s.created_at
FROM public.suppliers s
LEFT JOIN public.purchases p ON p.supplier_id = s.id
GROUP BY s.id, s.name, s.code, s.contact_person, s.phone, s.email, s.credit_limit, s.status, s.created_at
ORDER BY COALESCE(SUM(p.total), 0) DESC;

-- Recent supplier transactions (purchases)
CREATE OR REPLACE VIEW public.supplier_recent_purchases AS
SELECT 
  p.id,
  p.purchase_no,
  s.name as supplier_name,
  s.code as supplier_code,
  p.total,
  p.amount_paid,
  p.balance_due,
  p.payment_status,
  st.name as store_name,
  p.invoice_no,
  p.due_date,
  p.created_at,
  COUNT(pi.id) as item_count
FROM public.purchases p
LEFT JOIN public.suppliers s ON s.id = p.supplier_id
LEFT JOIN public.stores st ON st.id = p.store_id
LEFT JOIN public.purchase_items pi ON pi.purchase_id = p.id
GROUP BY p.id, s.name, s.code, st.name
ORDER BY p.created_at DESC
LIMIT 100;

-- Supplier payment aging (overdue & upcoming)
CREATE OR REPLACE VIEW public.supplier_payment_aging AS
SELECT 
  p.id,
  p.purchase_no,
  s.name as supplier_name,
  p.total,
  p.balance_due,
  p.due_date,
  CURRENT_DATE - p.due_date as days_overdue,
  CASE 
    WHEN p.balance_due = 0 THEN 'Paid'
    WHEN CURRENT_DATE > p.due_date THEN 'Overdue'
    WHEN CURRENT_DATE > p.due_date - interval '7 days' THEN 'Due Soon'
    ELSE 'Not Due'
  END as payment_status,
  p.payment_status as recorded_status,
  p.created_at
FROM public.purchases p
LEFT JOIN public.suppliers s ON s.id = p.supplier_id
WHERE p.balance_due > 0
ORDER BY p.due_date ASC;

-- Supplier ledger with running balance
CREATE OR REPLACE VIEW public.supplier_ledger_detailed AS
SELECT 
  s.id,
  s.name as supplier_name,
  p.id as purchase_id,
  p.purchase_no,
  p.created_at as transaction_date,
  p.total as amount_debit,
  pp.amount as payment_credit,
  p.balance_due,
  'Purchase' as transaction_type
FROM public.suppliers s
LEFT JOIN public.purchases p ON p.supplier_id = s.id
LEFT JOIN public.purchase_payments pp ON pp.purchase_id = p.id
ORDER BY s.id, p.created_at DESC;

-- ================= EXPENSE DASHBOARD VIEWS =================

-- Expense summary by category
CREATE OR REPLACE VIEW public.expense_category_summary AS
SELECT 
  ec.id,
  ec.name as category_name,
  COUNT(e.id) as expense_count,
  COALESCE(SUM(e.amount), 0) as total_amount,
  COALESCE(SUM(e.amount) FILTER (WHERE e.created_at >= now() - interval '30 days'), 0) as amount_last_30d,
  COALESCE(SUM(e.amount) FILTER (WHERE e.created_at >= now() - interval '1 year'), 0) as amount_last_year,
  COUNT(e.id) FILTER (WHERE e.approval_status = 'pending') as pending_count,
  COUNT(e.id) FILTER (WHERE e.approval_status = 'approved') as approved_count,
  COUNT(e.id) FILTER (WHERE e.approval_status = 'rejected') as rejected_count,
  MAX(e.created_at) as last_expense_date
FROM public.expense_categories ec
LEFT JOIN public.expenses e ON e.category_id = ec.id
GROUP BY ec.id, ec.name
ORDER BY COALESCE(SUM(e.amount), 0) DESC;

-- Expense summary by payment method
CREATE OR REPLACE VIEW public.expense_payment_method_summary AS
SELECT 
  e.payment_method,
  COUNT(e.id) as transaction_count,
  COALESCE(SUM(e.amount), 0) as total_amount,
  COALESCE(AVG(e.amount), 0) as average_amount,
  MIN(e.amount) as min_amount,
  MAX(e.amount) as max_amount,
  COUNT(e.id) FILTER (WHERE e.approval_status = 'pending') as pending_approvals
FROM public.expenses e
WHERE e.payment_method IS NOT NULL
GROUP BY e.payment_method
ORDER BY COALESCE(SUM(e.amount), 0) DESC;

-- Recent expenses (for dashboard activity)
CREATE OR REPLACE VIEW public.expenses_recent AS
SELECT 
  e.id,
  e.expense_no,
  ec.name as category,
  e.description,
  s.name as supplier_name,
  e.amount,
  e.payment_method,
  u.email as paid_by,
  b.name as branch_name,
  e.approval_status,
  e.receipt_ref,
  e.expense_date,
  e.created_at
FROM public.expenses e
LEFT JOIN public.expense_categories ec ON ec.id = e.category_id
LEFT JOIN public.suppliers s ON s.id = e.supplier_id
LEFT JOIN auth.users u ON u.id = e.paid_by
LEFT JOIN public.branches b ON b.id = e.branch_id
ORDER BY e.created_at DESC
LIMIT 100;

-- Pending expenses awaiting approval
CREATE OR REPLACE VIEW public.expenses_pending_approval AS
SELECT 
  e.id,
  e.expense_no,
  ec.name as category,
  e.amount,
  u.email as submitted_by,
  b.name as branch_name,
  DATE_TRUNC('day', now()) - DATE_TRUNC('day', e.created_at) as days_pending,
  e.expense_date,
  e.created_at
FROM public.expenses e
LEFT JOIN public.expense_categories ec ON ec.id = e.category_id
LEFT JOIN auth.users u ON u.id = e.paid_by
LEFT JOIN public.branches b ON b.id = e.branch_id
WHERE e.approval_status = 'pending'
ORDER BY e.created_at ASC;

-- Expense trend (daily, weekly, monthly)
CREATE OR REPLACE VIEW public.expense_trend_daily AS
SELECT 
  DATE_TRUNC('day', e.created_at)::date as expense_date,
  COUNT(e.id) as expense_count,
  COALESCE(SUM(e.amount), 0) as daily_total,
  COUNT(e.id) FILTER (WHERE e.approval_status = 'approved') as approved_count
FROM public.expenses e
WHERE e.created_at >= now() - interval '90 days'
GROUP BY DATE_TRUNC('day', e.created_at)::date
ORDER BY expense_date DESC;

-- ================= COMPOSITE DASHBOARD VIEWS =================

-- Overall business summary for dashboard
CREATE OR REPLACE VIEW public.business_dashboard_summary AS
SELECT 
  'Stores' as metric_type,
  COUNT(*) as count,
  null::numeric as amount
FROM public.stores
UNION ALL
SELECT 
  'Products',
  COUNT(*),
  null
FROM public.products
UNION ALL
SELECT 
  'Suppliers',
  COUNT(*),
  null
FROM public.suppliers
UNION ALL
SELECT 
  'Total Inventory Value',
  null,
  COALESCE(SUM(quantity * unit_cost), 0)
FROM public.stock_inventory
UNION ALL
SELECT 
  'Outstanding Payables',
  null,
  COALESCE(SUM(balance_due), 0)
FROM public.purchases
WHERE balance_due > 0
UNION ALL
SELECT 
  'Total Expenses (30d)',
  null,
  COALESCE(SUM(amount), 0)
FROM public.expenses
WHERE created_at >= now() - interval '30 days';

-- Grant permissions for all dashboard views
DO $$
DECLARE
  v_view text;
BEGIN
  FOR v_view IN 
    SELECT tablename FROM pg_views 
    WHERE schemaname = 'public' 
    AND tablename LIKE '%summary%' 
    OR tablename LIKE '%aging%' 
    OR tablename LIKE '%recent%'
    OR tablename LIKE '%trend%'
    OR tablename LIKE '%dashboard%'
    OR tablename LIKE '%ledger%'
  LOOP
    EXECUTE 'GRANT SELECT ON public.' || v_view || ' TO authenticated';
    EXECUTE 'GRANT SELECT ON public.' || v_view || ' TO service_role';
  END LOOP;
END $$;

-- Index for performance on common queries
CREATE INDEX IF NOT EXISTS idx_expenses_category_status ON public.expenses(category_id, approval_status);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_payment_status ON public.purchases(payment_status, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON public.stock_movements(created_at DESC);
