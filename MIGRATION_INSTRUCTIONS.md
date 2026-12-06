# Database Migration Instructions

## ⚠️ CRITICAL: Run Migrations in This Exact Order

The migrations MUST be run sequentially. Do NOT run them all at once.

---

## Step 1: Run Core Tables & Types
**File:** `supabase/migrations/20260718_erp_core.sql`

1. Go to [Supabase Dashboard](https://app.supabase.com)
2. Select your project
3. Go to **SQL Editor** → **New Query**
4. Copy and paste **ALL** content from `supabase/migrations/20260718_erp_core.sql`
5. Click **Run** and wait for ✅ success
6. You should see: "No errors" or "Query successful"

This creates:
- ENUMs: `movement_type`, `transfer_status`, `approval_status`
- Tables: `stores`, `stock_movements`, `transfers`, `suppliers`, `purchases`, `expenses`, `audit_logs`, `offline_queue`
- Policies and indexes

---

## Step 2: Run Functions & Triggers
**File:** `supabase/migrations/20260718_rpcs_triggers.sql`

1. Create a **NEW Query** in SQL Editor
2. Copy and paste **ALL** content from `supabase/migrations/20260718_rpcs_triggers.sql`
3. Click **Run** and wait for ✅ success
4. Wait ~3-5 seconds for all triggers to attach

This creates:
- RPC functions: `process_purchase()`, `approve_transfer()`, `dispatch_transfer()`, `receive_transfer()`
- Audit logging triggers on all tables

---

## Step 3: Run Stock Inventory
**File:** `supabase/migrations/20260718_stock_inventory.sql`

1. Create a **NEW Query** in SQL Editor
2. Copy and paste **ALL** content from `supabase/migrations/20260718_stock_inventory.sql`
3. Click **Run** and wait for ✅ success

This creates:
- Table: `stock_inventory`
- Functions: `adjust_stock()`, `transfer_stock()`
- Views: `low_stock_alert`, `out_of_stock_alert`

---

## Step 4: Run Dashboard Views
**File:** `supabase/migrations/20260718_dashboard_views.sql`

1. Create a **NEW Query** in SQL Editor
2. Copy and paste **ALL** content from `supabase/migrations/20260718_dashboard_views.sql`
3. Click **Run** and wait for ✅ success

This creates:
- Store dashboard views
- Supplier performance views
- Expense analytics views
- Business summary view
- Performance indexes

---

## ✅ Verification

After all 4 migrations run successfully, verify by running this query:

```sql
SELECT 
  (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public') as table_count,
  (SELECT COUNT(*) FROM information_schema.views WHERE table_schema='public') as view_count,
  (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema='public') as function_count;
```

Expected results:
- `table_count` >= 13
- `view_count` >= 10
- `function_count` >= 5

---

## ❌ Troubleshooting

**Error: "relation does not exist"**
- You ran migrations out of order
- Solution: Run them sequentially, Step 1 → 2 → 3 → 4

**Error: "column does not exist"**
- Previous migration didn't complete
- Solution: Check SQL Editor for errors, retry that migration

**Error: "syntax error"**
- The migration file has a typo
- Solution: Contact support with the error message

