/**
 * SQLite schema for the embedded desktop backend.
 * Ported 1:1 from backend/database/migrations (Laravel) so the local API is
 * wire-compatible with the remote server. Timestamps are stored as
 * 'YYYY-MM-DD HH:MM:SS' UTC strings, matching Laravel/SQLite conventions.
 */

export const SCHEMA_VERSION = 9;

export const MIGRATIONS: { version: number; sql: string[] }[] = [
  {
    version: 1,
    sql: [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT,
        email TEXT NOT NULL UNIQUE,
        email_verified_at TEXT,
        password TEXT NOT NULL,
        remember_token TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        full_name TEXT,
        phone TEXT,
        email TEXT,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        national_id TEXT,
        photo_url TEXT,
        last_login_at TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS user_roles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        created_at TEXT,
        UNIQUE(user_id, role)
      )`,
      `CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        phone TEXT,
        address TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS product_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT UNIQUE,
        contact_person TEXT,
        phone TEXT,
        phone_alt TEXT,
        email TEXT,
        website TEXT,
        kra_pin TEXT,
        registration_no TEXT,
        bank_details TEXT,
        payment_terms TEXT,
        credit_limit REAL NOT NULL DEFAULT 0,
        payment_period INTEGER NOT NULL DEFAULT 0,
        due_days INTEGER NOT NULL DEFAULT 0,
        address TEXT,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sku TEXT UNIQUE,
        barcode TEXT,
        category_id TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
        unit TEXT NOT NULL DEFAULT 'piece',
        pack_size REAL NOT NULL DEFAULT 1,
        cost_price REAL NOT NULL DEFAULT 0,
        selling_price REAL NOT NULL DEFAULT 0,
        reorder_level REAL NOT NULL DEFAULT 0,
        description TEXT,
        image_url TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_products_name ON products(name)`,
      `CREATE TABLE IF NOT EXISTS product_stock (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        quantity REAL NOT NULL DEFAULT 0,
        updated_at TEXT,
        UNIQUE(product_id, branch_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_product_stock_branch ON product_stock(branch_id)`,
      `CREATE TABLE IF NOT EXISTS stock_movements (
        id TEXT PRIMARY KEY,
        transaction_no TEXT UNIQUE,
        movement_type TEXT NOT NULL,
        product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
        batch_number TEXT,
        quantity REAL NOT NULL,
        unit_cost REAL NOT NULL DEFAULT 0,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        from_store_id TEXT,
        to_store_id TEXT,
        user_id TEXT,
        performed_by TEXT,
        device_info TEXT,
        reason TEXT,
        notes TEXT,
        approval_status TEXT NOT NULL DEFAULT 'pending',
        approved_by TEXT,
        reference TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at)`,
      `CREATE TABLE IF NOT EXISTS purchase_orders (
        id TEXT PRIMARY KEY,
        order_no TEXT NOT NULL UNIQUE,
        supplier_id TEXT NOT NULL REFERENCES suppliers(id),
        branch_id TEXT NOT NULL REFERENCES branches(id),
        status TEXT NOT NULL DEFAULT 'draft',
        payment_type TEXT NOT NULL DEFAULT 'paid_on_delivery',
        payment_period INTEGER,
        due_date TEXT,
        order_date TEXT,
        expected_date TEXT,
        received_date TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        tax REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_by TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status)`,
      `CREATE TABLE IF NOT EXISTS purchase_order_items (
        id TEXT PRIMARY KEY,
        purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        quantity REAL NOT NULL,
        unit_cost REAL NOT NULL,
        received_qty REAL NOT NULL DEFAULT 0,
        subtotal REAL NOT NULL DEFAULT 0,
        created_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY,
        purchase_no TEXT NOT NULL UNIQUE,
        supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
        store_id TEXT,
        branch_id TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        tax REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        amount_paid REAL NOT NULL DEFAULT 0,
        balance_due REAL NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'paid',
        invoice_no TEXT,
        due_date TEXT,
        received_by TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_purchases_created ON purchases(created_at)`,
      `CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
        product_id TEXT,
        batch_number TEXT,
        quantity REAL NOT NULL,
        unit_cost REAL NOT NULL,
        subtotal REAL NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_payments (
        id TEXT PRIMARY KEY,
        purchase_id TEXT REFERENCES purchases(id) ON DELETE CASCADE,
        method TEXT NOT NULL,
        amount REAL NOT NULL,
        reference TEXT,
        received_by TEXT,
        created_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        address TEXT,
        credit_limit REAL NOT NULL DEFAULT 0,
        current_balance REAL NOT NULL DEFAULT 0,
        notes TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name)`,
      `CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone)`,
      `CREATE TABLE IF NOT EXISTS shifts (
        id TEXT PRIMARY KEY,
        cashier_id TEXT NOT NULL REFERENCES users(id),
        branch_id TEXT NOT NULL REFERENCES branches(id),
        status TEXT NOT NULL DEFAULT 'open',
        opened_at TEXT,
        closed_at TEXT,
        opening_cash REAL NOT NULL DEFAULT 0,
        closing_cash REAL,
        expected_cash REAL NOT NULL DEFAULT 0,
        total_sales REAL NOT NULL DEFAULT 0,
        total_cash REAL NOT NULL DEFAULT 0,
        total_mpesa REAL NOT NULL DEFAULT 0,
        total_card REAL NOT NULL DEFAULT 0,
        total_credit REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_shifts_status ON shifts(status)`,
      `CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY,
        receipt_no TEXT NOT NULL UNIQUE,
        branch_id TEXT NOT NULL REFERENCES branches(id),
        cashier_id TEXT NOT NULL REFERENCES users(id),
        shift_id TEXT REFERENCES shifts(id) ON DELETE SET NULL,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        subtotal REAL NOT NULL DEFAULT 0,
        discount REAL NOT NULL DEFAULT 0,
        tax REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        amount_paid REAL NOT NULL DEFAULT 0,
        balance_due REAL NOT NULL DEFAULT 0,
        sale_type TEXT NOT NULL DEFAULT 'cash',
        payment_status TEXT NOT NULL DEFAULT 'paid',
        notes TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at)`,
      `CREATE TABLE IF NOT EXISTS sale_items (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        product_name TEXT NOT NULL,
        quantity REAL NOT NULL,
        unit_price REAL NOT NULL,
        cost_price REAL NOT NULL DEFAULT 0,
        subtotal REAL NOT NULL,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id)`,
      `CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        sale_id TEXT REFERENCES sales(id) ON DELETE CASCADE,
        method TEXT NOT NULL,
        amount REAL NOT NULL,
        reference TEXT,
        mpesa_status TEXT,
        received_by TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_payments_method ON payments(method)`,
      `CREATE TABLE IF NOT EXISTS credit_payments (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
        amount REAL NOT NULL,
        method TEXT NOT NULL DEFAULT 'cash',
        reference TEXT,
        notes TEXT,
        received_by TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_credit_payments_customer ON credit_payments(customer_id)`,
      `CREATE TABLE IF NOT EXISTS vehicles (
        id TEXT PRIMARY KEY,
        plate_no TEXT NOT NULL UNIQUE,
        model TEXT,
        capacity_kg REAL,
        assigned_driver TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY,
        sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        distributor_id TEXT,
        driver_id TEXT,
        vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        delivery_address TEXT,
        contact_phone TEXT,
        scheduled_for TEXT,
        dispatched_at TEXT,
        delivered_at TEXT,
        amount_due REAL NOT NULL DEFAULT 0,
        amount_collected REAL NOT NULL DEFAULT 0,
        pod_signer TEXT,
        pod_notes TEXT,
        notes TEXT,
        created_by TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_deliveries_status ON deliveries(status)`,
      `CREATE INDEX IF NOT EXISTS idx_deliveries_driver ON deliveries(driver_id)`,
      `CREATE INDEX IF NOT EXISTS idx_deliveries_distributor ON deliveries(distributor_id)`,
      `CREATE TABLE IF NOT EXISTS trips (
        id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
        started_at TEXT,
        ended_at TEXT,
        start_odometer REAL,
        end_odometer REAL,
        notes TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS stores (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT UNIQUE,
        type TEXT NOT NULL,
        branch_id TEXT,
        manager TEXT,
        phone TEXT,
        email TEXT,
        address TEXT,
        capacity INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS transfers (
        id TEXT PRIMARY KEY,
        transfer_no TEXT NOT NULL UNIQUE,
        requested_by TEXT,
        approved_by TEXT,
        driver TEXT,
        vehicle TEXT,
        from_store_id TEXT NOT NULL REFERENCES stores(id),
        to_store_id TEXT NOT NULL REFERENCES stores(id),
        dispatch_date TEXT,
        receive_date TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        notes TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status)`,
      `CREATE TABLE IF NOT EXISTS transfer_items (
        id TEXT PRIMARY KEY,
        transfer_id TEXT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
        product_id TEXT,
        batch_number TEXT,
        quantity REAL NOT NULL,
        unit_cost REAL NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS expense_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        expense_no TEXT NOT NULL UNIQUE,
        category_id TEXT REFERENCES expense_categories(id) ON DELETE SET NULL,
        description TEXT,
        supplier_id TEXT,
        branch_id TEXT,
        store_id TEXT,
        amount REAL NOT NULL,
        payment_method TEXT,
        paid_by TEXT,
        expense_date TEXT,
        receipt_ref TEXT,
        attachments TEXT,
        recurring INTEGER NOT NULL DEFAULT 0,
        recurrence TEXT,
        approval_status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_expenses_created ON expenses(created_at)`,
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        source_table TEXT NOT NULL,
        source_id TEXT,
        action TEXT NOT NULL,
        performed_by TEXT,
        device_info TEXT,
        branch_id TEXT,
        old_value TEXT,
        new_value TEXT,
        reason TEXT,
        reference_no TEXT,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_audit_source ON audit_logs(source_table, source_id)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at)`,
      `CREATE TABLE IF NOT EXISTS offline_queue (
        id TEXT PRIMARY KEY,
        device_id TEXT,
        user_id TEXT,
        action_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_offline_queue_status ON offline_queue(status)`,
      `CREATE TABLE IF NOT EXISTS sync_operations (
        op_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        device_id TEXT,
        type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'processing',
        response TEXT,
        error TEXT,
        created_at TEXT,
        processed_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS sync_changes (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        action TEXT NOT NULL,
        data TEXT,
        user_id TEXT,
        changed_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sync_changes_table_seq ON sync_changes(table_name, seq)`,
      `CREATE TABLE IF NOT EXISTS api_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        name TEXT,
        expires_at TEXT,
        created_at TEXT,
        last_used_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id)`,
      `CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS remote_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        op_id TEXT,
        method TEXT,
        path TEXT,
        body TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT,
        sent_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_remote_outbox_status ON remote_outbox(status)`,
      `CREATE TABLE IF NOT EXISTS id_map (
        local_id TEXT PRIMARY KEY,
        remote_id TEXT NOT NULL,
        kind TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_id_map_remote ON id_map(remote_id)`,
      `CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT
      )`,
    ],
  },
  {
    version: 2,
    sql: [
      `ALTER TABLE products ADD COLUMN wholesale_price REAL`,
      `ALTER TABLE sales ADD COLUMN channel TEXT NOT NULL DEFAULT 'retail'`,
      `ALTER TABLE sale_items ADD COLUMN price_tier TEXT NOT NULL DEFAULT 'retail'`,
    ],
  },
  {
    version: 3,
    sql: [
      // Durable record of sync conflicts/failures. A pull change or push
      // outcome that cannot be applied safely is preserved here instead of
      // being silently dropped or stalling the feed.
      `CREATE TABLE IF NOT EXISTS sync_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        direction TEXT NOT NULL,
        stream TEXT,
        table_name TEXT,
        record_id TEXT,
        remote_seq INTEGER,
        payload TEXT,
        error TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT,
        resolved_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts(status)`,
      `CREATE INDEX IF NOT EXISTS idx_sync_conflicts_record ON sync_conflicts(table_name, record_id)`,
      // Per-stream durable cursors/checkpoints (e.g. bootstrap per-table
      // progress) so interrupted work resumes exactly where it stopped.
      `CREATE TABLE IF NOT EXISTS sync_cursors (
        stream TEXT PRIMARY KEY,
        cursor TEXT NOT NULL,
        updated_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_remote_outbox_op ON remote_outbox(op_id)`,
      `CREATE INDEX IF NOT EXISTS idx_remote_outbox_kind_status ON remote_outbox(kind, status, seq)`,
    ],
  },
  {
    version: 4,
    sql: [
      // Wholesale policy fields (server migration 2026_12_06_100000):
      // per-line minimum order quantity and customer wholesale eligibility.
      `ALTER TABLE products ADD COLUMN min_order_qty REAL`,
      `ALTER TABLE customers ADD COLUMN is_wholesale_account INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    version: 5,
    sql: [
      // Wholesale commerce fields (server migration 2026_12_07_100000):
      // pack-size enforcement, JSON volume price tiers, dedicated credit limit.
      `ALTER TABLE products ADD COLUMN wholesale_pack_size REAL`,
      `ALTER TABLE products ADD COLUMN wholesale_tiers TEXT`,
      `ALTER TABLE customers ADD COLUMN wholesale_credit_limit REAL`,
    ],
  },
  {
    version: 6,
    sql: [
      // Stock-ledger parity with the server (audit: 247 bootstrap conflicts).
      //  - unit_cost: server permits NULL; local NOT NULL rejected ~85 rows.
      //    Rebuilt nullable — explicit NULL is preserved, never coerced to 0.
      //  - product_id: server keeps ledger history for products later deleted;
      //    ~176 production movements reference products that no longer exist.
      //    The FK is dropped ONLY on this ledger table so the original
      //    product_id is stored verbatim. Integrity trade-off: stock_movements
      //    may reference products absent locally (historical truth); all other
      //    tables keep their constraints, and stock math is unaffected because
      //    balances live in product_stock, not this ledger.
      // SQLite cannot ALTER COLUMN/FK, so the table is rebuilt in place.
      `CREATE TABLE stock_movements_v6 (
        id TEXT PRIMARY KEY,
        transaction_no TEXT UNIQUE,
        movement_type TEXT NOT NULL,
        product_id TEXT,
        batch_number TEXT,
        quantity REAL NOT NULL,
        unit_cost REAL DEFAULT 0,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        from_store_id TEXT,
        to_store_id TEXT,
        user_id TEXT,
        performed_by TEXT,
        device_info TEXT,
        reason TEXT,
        notes TEXT,
        approval_status TEXT NOT NULL DEFAULT 'pending',
        approved_by TEXT,
        reference TEXT,
        created_at TEXT
      )`,
      `INSERT INTO stock_movements_v6 (id, transaction_no, movement_type, product_id, batch_number, quantity, unit_cost, branch_id, from_store_id, to_store_id, user_id, performed_by, device_info, reason, notes, approval_status, approved_by, reference, created_at)
        SELECT id, transaction_no, movement_type, product_id, batch_number, quantity, unit_cost, branch_id, from_store_id, to_store_id, user_id, performed_by, device_info, reason, notes, approval_status, approved_by, reference, created_at FROM stock_movements`,
      `DROP TABLE stock_movements`,
      `ALTER TABLE stock_movements_v6 RENAME TO stock_movements`,
      `CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at)`,
    ],
  },
  {
    version: 7,
    sql: [
      // Canonical credit invoices (server migration 2026_12_06_125619). One
      // invoice per credit sale; line items/totals/balance are derived from
      // the referenced sale + payments, never duplicated here. sale_id UNIQUE
      // enforces one-invoice-per-sale even under retries.
      `CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        invoice_no TEXT NOT NULL UNIQUE,
        sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id) ON DELETE CASCADE,
        customer_id TEXT NOT NULL REFERENCES customers(id),
        branch_id TEXT NOT NULL REFERENCES branches(id),
        cashier_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id)`,
      `CREATE INDEX IF NOT EXISTS idx_invoices_created ON invoices(created_at)`,
    ],
  },
  {
    version: 8,
    sql: [
      // Canonical payment engine (server migration 2026_12_08_000000). Mirrors
      // the Laravel payments columns, payment_configs and stk_requests so
      // offline checkout enforces the same tender rules the server will.
      `ALTER TABLE payments ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed'`,
      `ALTER TABLE payments ADD COLUMN provider TEXT`,
      `ALTER TABLE payments ADD COLUMN destination_account TEXT`,
      `ALTER TABLE payments ADD COLUMN transaction_id TEXT`,
      `ALTER TABLE payments ADD COLUMN checkout_request_id TEXT`,
      `ALTER TABLE payments ADD COLUMN idempotency_key TEXT`,
      `ALTER TABLE payments ADD COLUMN confirmation TEXT`,
      `ALTER TABLE payments ADD COLUMN branch_id TEXT`,
      `ALTER TABLE payments ADD COLUMN confirmed_by TEXT`,
      `ALTER TABLE payments ADD COLUMN confirmed_at TEXT`,
      `ALTER TABLE payments ADD COLUMN reversal_of TEXT`,
      `ALTER TABLE payments ADD COLUMN reversed_at TEXT`,
      `ALTER TABLE payments ADD COLUMN reversed_by TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency ON payments(idempotency_key)`,
      `CREATE INDEX IF NOT EXISTS idx_payments_status_method ON payments(status, method)`,
      `CREATE INDEX IF NOT EXISTS idx_payments_checkout ON payments(checkout_request_id)`,
      `CREATE TABLE IF NOT EXISTS payment_configs (
        id TEXT PRIMARY KEY,
        scope_key TEXT NOT NULL,
        branch_id TEXT,
        method TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        till_number TEXT,
        till_name TEXT,
        paybill_number TEXT,
        paybill_name TEXT,
        bank_name TEXT,
        destination_account TEXT,
        mode TEXT NOT NULL DEFAULT 'manual',
        account_ref_rule TEXT,
        updated_by TEXT,
        created_at TEXT,
        updated_at TEXT,
        UNIQUE(scope_key, method)
      )`,
      `CREATE TABLE IF NOT EXISTS stk_requests (
        id TEXT PRIMARY KEY,
        checkout_request_id TEXT NOT NULL UNIQUE,
        merchant_request_id TEXT,
        phone TEXT NOT NULL,
        amount REAL NOT NULL,
        account_reference TEXT,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        result_code TEXT,
        result_desc TEXT,
        mpesa_receipt TEXT,
        created_by TEXT,
        consumed_payment_id TEXT,
        created_at TEXT,
        updated_at TEXT
      )`,
    ],
  },
  {
    version: 9,
    sql: [
      // Terminal-local printing engine. Deliberately NOT in TABLES — printer
      // assignments and pending jobs belong to this device only and must
      // never sync (a remote pull must not trigger a second print).
      `CREATE TABLE IF NOT EXISTS printer_configs (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL UNIQUE,
        printer_name TEXT,
        paper_size TEXT,
        copies INTEGER NOT NULL DEFAULT 1,
        silent INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS print_jobs (
        id TEXT PRIMARY KEY,
        doc_type TEXT NOT NULL,
        sale_id TEXT,
        invoice_id TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        printer_name TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        next_retry_at TEXT,
        created_at TEXT,
        printed_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status, next_retry_at)`,
      `CREATE INDEX IF NOT EXISTS idx_print_jobs_sale ON print_jobs(sale_id)`,
    ],
  },
];

/** Column types used for filter value normalization (datetime detection). */
export const COLUMN_TYPES: Record<string, Record<string, string>> = {
  users: { created_at: 'datetime', updated_at: 'datetime', email_verified_at: 'datetime', last_login_at: 'datetime' },
  profiles: { created_at: 'datetime', updated_at: 'datetime', last_login_at: 'datetime' },
  user_roles: { created_at: 'datetime' },
  branches: { created_at: 'datetime' },
  product_categories: { created_at: 'datetime', updated_at: 'datetime' },
  suppliers: { created_at: 'datetime', updated_at: 'datetime' },
  products: { created_at: 'datetime', updated_at: 'datetime' },
  product_stock: { updated_at: 'datetime' },
  stock_movements: { created_at: 'datetime' },
  purchase_orders: { created_at: 'datetime', updated_at: 'datetime', due_date: 'date', order_date: 'date', expected_date: 'date', received_date: 'date' },
  purchase_order_items: { created_at: 'datetime' },
  purchases: { created_at: 'datetime', due_date: 'date' },
  purchase_items: {},
  purchase_payments: { created_at: 'datetime' },
  customers: { created_at: 'datetime', updated_at: 'datetime' },
  shifts: { created_at: 'datetime', updated_at: 'datetime', opened_at: 'datetime', closed_at: 'datetime' },
  sales: { created_at: 'datetime' },
  sale_items: { created_at: 'datetime' },
  payments: { created_at: 'datetime', confirmed_at: 'datetime', reversed_at: 'datetime' },
  payment_configs: { created_at: 'datetime', updated_at: 'datetime' },
  stk_requests: { created_at: 'datetime', updated_at: 'datetime' },
  credit_payments: { created_at: 'datetime' },
  invoices: { created_at: 'datetime' },
  vehicles: { created_at: 'datetime', updated_at: 'datetime' },
  deliveries: { created_at: 'datetime', updated_at: 'datetime', scheduled_for: 'datetime', dispatched_at: 'datetime', delivered_at: 'datetime' },
  trips: { created_at: 'datetime', updated_at: 'datetime', started_at: 'datetime', ended_at: 'datetime' },
  stores: { created_at: 'datetime', updated_at: 'datetime' },
  transfers: { created_at: 'datetime', updated_at: 'datetime', dispatch_date: 'datetime', receive_date: 'datetime' },
  transfer_items: {},
  expense_categories: {},
  expenses: { created_at: 'datetime', expense_date: 'date' },
  audit_logs: { created_at: 'datetime' },
  offline_queue: { created_at: 'datetime', updated_at: 'datetime' },
  sync_changes: { changed_at: 'datetime' },
  sync_conflicts: { created_at: 'datetime', resolved_at: 'datetime' },
  sync_cursors: { updated_at: 'datetime' },
};
