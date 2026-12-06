/**
 * Embed relation map — mirrors backend/app/Support/TableRegistry.php +
 * the Eloquent relations on the models. `kind: 'one'` is a belongsTo/hasOne
 * (object|null), `kind: 'many'` is hasMany (array).
 */
export interface Rel {
  kind: 'one' | 'many';
  /** Column on THIS table holding the FK (one) — or the PK matched by the child FK (many). */
  localKey: string;
  /** Related table. */
  table: string;
  /** FK column on the RELATED table. */
  foreignKey: string;
}

const one = (localKey: string, table: string, foreignKey = 'id'): Rel => ({ kind: 'one', localKey, table, foreignKey });
const many = (localKey: string, table: string, foreignKey: string): Rel => ({ kind: 'many', localKey, table, foreignKey });

export const RELATIONS: Record<string, Record<string, Rel>> = {
  profiles: {
    branch: one('branch_id', 'branches'),
    branches: one('branch_id', 'branches'),
  },
  user_roles: {
    profiles: one('user_id', 'profiles', 'id'),
    profile: one('user_id', 'profiles', 'id'),
  },
  products: {
    category: one('category_id', 'product_categories'),
    categories: one('category_id', 'product_categories'),
    product_categories: one('category_id', 'product_categories'),
    product_stock: many('id', 'product_stock', 'product_id'),
  },
  product_stock: {
    product: one('product_id', 'products'),
    products: one('product_id', 'products'),
    branch: one('branch_id', 'branches'),
    branches: one('branch_id', 'branches'),
  },
  stock_movements: {
    product: one('product_id', 'products'),
    products: one('product_id', 'products'),
    branch: one('branch_id', 'branches'),
    branches: one('branch_id', 'branches'),
  },
  purchase_orders: {
    supplier: one('supplier_id', 'suppliers'),
    suppliers: one('supplier_id', 'suppliers'),
    branch: one('branch_id', 'branches'),
    branches: one('branch_id', 'branches'),
    items: many('id', 'purchase_order_items', 'purchase_order_id'),
    purchase_order_items: many('id', 'purchase_order_items', 'purchase_order_id'),
  },
  purchase_order_items: {
    product: one('product_id', 'products'),
    products: one('product_id', 'products'),
  },
  purchases: {
    supplier: one('supplier_id', 'suppliers'),
    items: many('id', 'purchase_items', 'purchase_id'),
    payments: many('id', 'purchase_payments', 'purchase_id'),
  },
  purchase_items: {
    product: one('product_id', 'products'),
  },
  customers: {},
  shifts: {
    branches: one('branch_id', 'branches'),
    branch: one('branch_id', 'branches'),
    profiles: one('cashier_id', 'profiles', 'id'),
    profile: one('cashier_id', 'profiles', 'id'),
  },
  sales: {
    customers: one('customer_id', 'customers'),
    customer: one('customer_id', 'customers'),
    branches: one('branch_id', 'branches'),
    branch: one('branch_id', 'branches'),
    sale_items: many('id', 'sale_items', 'sale_id'),
    items: many('id', 'sale_items', 'sale_id'),
    payments: many('id', 'payments', 'sale_id'),
    shifts: one('shift_id', 'shifts'),
  },
  sale_items: {
    products: one('product_id', 'products'),
    product: one('product_id', 'products'),
  },
  payments: {
    sales: one('sale_id', 'sales'),
    sale: one('sale_id', 'sales'),
  },
  credit_payments: {
    customers: one('customer_id', 'customers'),
    customer: one('customer_id', 'customers'),
    sales: one('sale_id', 'sales'),
    sale: one('sale_id', 'sales'),
  },
  invoices: {
    sales: one('sale_id', 'sales'),
    sale: one('sale_id', 'sales'),
    customers: one('customer_id', 'customers'),
    customer: one('customer_id', 'customers'),
    branches: one('branch_id', 'branches'),
    branch: one('branch_id', 'branches'),
  },
  vehicles: {},
  deliveries: {
    customers: one('customer_id', 'customers'),
    customer: one('customer_id', 'customers'),
    vehicles: one('vehicle_id', 'vehicles'),
    vehicle: one('vehicle_id', 'vehicles'),
    sales: one('sale_id', 'sales'),
    sale: one('sale_id', 'sales'),
    branches: one('branch_id', 'branches'),
  },
  trips: {
    vehicles: one('vehicle_id', 'vehicles'),
    vehicle: one('vehicle_id', 'vehicles'),
  },
  stores: {},
  transfers: {
    transfer_items: many('id', 'transfer_items', 'transfer_id'),
    items: many('id', 'transfer_items', 'transfer_id'),
    from_store: one('from_store_id', 'stores'),
    to_store: one('to_store_id', 'stores'),
  },
  transfer_items: {
    products: one('product_id', 'products'),
  },
  expenses: {
    category: one('category_id', 'expense_categories'),
    expense_categories: one('category_id', 'expense_categories'),
  },
  expense_categories: {},
  audit_logs: {},
  offline_queue: {},
};
