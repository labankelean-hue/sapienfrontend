
-- =========================
-- ENUMS
-- =========================
CREATE TYPE public.product_unit AS ENUM ('gram','kg','ml','litre','piece','packet','bottle','sachet');
CREATE TYPE public.stock_movement_type AS ENUM ('purchase','sale','adjustment','transfer_in','transfer_out','return','expiry','damage','opening');
CREATE TYPE public.purchase_status AS ENUM ('draft','ordered','partially_received','received','cancelled');

-- =========================
-- product_categories
-- =========================
CREATE TABLE public.product_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_categories TO authenticated;
GRANT ALL ON public.product_categories TO service_role;
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View categories" ON public.product_categories FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage categories" ON public.product_categories FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_categories_updated BEFORE UPDATE ON public.product_categories FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- suppliers
-- =========================
CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  email text,
  address text,
  contact_person text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.suppliers TO authenticated;
GRANT ALL ON public.suppliers TO service_role;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View suppliers" ON public.suppliers FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage suppliers" ON public.suppliers FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_suppliers_updated BEFORE UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- products
-- =========================
CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sku text UNIQUE,
  barcode text,
  category_id uuid REFERENCES public.product_categories(id) ON DELETE SET NULL,
  unit product_unit NOT NULL DEFAULT 'piece',
  pack_size numeric(12,3) NOT NULL DEFAULT 1,
  cost_price numeric(12,2) NOT NULL DEFAULT 0,
  selling_price numeric(12,2) NOT NULL DEFAULT 0,
  reorder_level numeric(12,3) NOT NULL DEFAULT 0,
  description text,
  image_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_products_category ON public.products(category_id);
CREATE INDEX idx_products_name ON public.products(name);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View products" ON public.products FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage products" ON public.products FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_products_updated BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- product_stock (per branch)
-- =========================
CREATE TABLE public.product_stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id, branch_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_stock TO authenticated;
GRANT ALL ON public.product_stock TO service_role;
ALTER TABLE public.product_stock ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View stock" ON public.product_stock FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage stock" ON public.product_stock FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_product_stock_updated BEFORE UPDATE ON public.product_stock FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- stock_movements
-- =========================
CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  movement_type stock_movement_type NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,2),
  reference text,
  notes text,
  performed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_movements_product ON public.stock_movements(product_id);
CREATE INDEX idx_movements_branch ON public.stock_movements(branch_id);
CREATE INDEX idx_movements_created ON public.stock_movements(created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stock_movements TO authenticated;
GRANT ALL ON public.stock_movements TO service_role;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View movements" ON public.stock_movements FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage movements" ON public.stock_movements FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));

-- =========================
-- purchase_orders
-- =========================
CREATE TABLE public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  status purchase_status NOT NULL DEFAULT 'draft',
  order_date date NOT NULL DEFAULT current_date,
  expected_date date,
  received_date date,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_po_supplier ON public.purchase_orders(supplier_id);
CREATE INDEX idx_po_status ON public.purchase_orders(status);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchase_orders TO authenticated;
GRANT ALL ON public.purchase_orders TO service_role;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View POs" ON public.purchase_orders FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage POs" ON public.purchase_orders FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));
CREATE TRIGGER trg_po_updated BEFORE UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =========================
-- purchase_order_items
-- =========================
CREATE TABLE public.purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,2) NOT NULL,
  received_qty numeric(14,3) NOT NULL DEFAULT 0,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_poi_po ON public.purchase_order_items(purchase_order_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchase_order_items TO authenticated;
GRANT ALL ON public.purchase_order_items TO service_role;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "View PO items" ON public.purchase_order_items FOR SELECT TO authenticated USING (true);
CREATE POLICY "Manage PO items" ON public.purchase_order_items FOR ALL TO authenticated
  USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'))
  WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'super_admin') OR has_role(auth.uid(),'manager'));

-- =========================
-- Function: apply a stock movement and update on-hand quantity atomically
-- =========================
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
  IF _movement_type IN ('purchase','return','transfer_in','opening','adjustment') THEN
    _delta := _quantity;
  ELSE
    _delta := -_quantity;
  END IF;

  -- For 'adjustment' the caller passes a signed quantity already
  IF _movement_type = 'adjustment' THEN
    _delta := _quantity;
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

-- =========================
-- Seed data: categories, suppliers, products, initial stock
-- =========================
INSERT INTO public.product_categories(name, description) VALUES
  ('Animal Feeds','Poultry, dairy, pig and calf feeds'),
  ('Veterinary Drugs','Antibiotics, dewormers, vaccines'),
  ('Agrochemicals','Herbicides, pesticides, fungicides'),
  ('Seeds','Certified crop and vegetable seeds'),
  ('Fertilizers','Planting and top-dress fertilizers'),
  ('Equipment','Sprayers, drinkers, feeders')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.suppliers(name, phone, email, contact_person, address) VALUES
  ('Unga Farm Care East Africa','+254711000101','sales@ungafarmcare.co.ke','John Kamau','Industrial Area, Nairobi'),
  ('Coopers Kenya Ltd','+254711000202','info@cooperskenya.co.ke','Mary Wanjiku','Nakuru'),
  ('Twiga Chemicals','+254711000303','sales@twigachem.co.ke','Peter Otieno','Nairobi'),
  ('Kenya Seed Company','+254711000404','sales@kenyaseed.com','Jane Achieng','Kitale')
ON CONFLICT DO NOTHING;

-- Ensure at least one branch exists (uses first branch if present)
INSERT INTO public.branches(name, phone, address)
SELECT 'Main Branch', '+254700000000', 'Nairobi HQ'
WHERE NOT EXISTS (SELECT 1 FROM public.branches);

-- Products
WITH cats AS (SELECT id, name FROM public.product_categories)
INSERT INTO public.products(name, sku, unit, pack_size, cost_price, selling_price, reorder_level, category_id, description) VALUES
  ('Layers Mash 70kg','FEED-LM70','kg',70, 3200, 3600, 10, (SELECT id FROM cats WHERE name='Animal Feeds'),'Complete layer ration'),
  ('Broiler Starter 50kg','FEED-BS50','kg',50, 3400, 3850, 8, (SELECT id FROM cats WHERE name='Animal Feeds'),'High protein starter'),
  ('Dairy Meal 70kg','FEED-DM70','kg',70, 2800, 3200, 10, (SELECT id FROM cats WHERE name='Animal Feeds'),'16% CP dairy meal'),
  ('Calf Pellets 25kg','FEED-CP25','kg',25, 1900, 2250, 6, (SELECT id FROM cats WHERE name='Animal Feeds'),'Weaner pellets'),
  ('Ivermectin 50ml','VET-IVM50','ml',50, 450, 650, 20, (SELECT id FROM cats WHERE name='Veterinary Drugs'),'Broad spectrum dewormer'),
  ('Oxytetracycline 100ml','VET-OXY100','ml',100, 380, 550, 25, (SELECT id FROM cats WHERE name='Veterinary Drugs'),'LA antibiotic'),
  ('Newcastle Vaccine 1000d','VET-ND1000','piece',1, 850, 1150, 15, (SELECT id FROM cats WHERE name='Veterinary Drugs'),'Live vaccine'),
  ('Albendazole Bolus','VET-ALB','piece',1, 40, 80, 100, (SELECT id FROM cats WHERE name='Veterinary Drugs'),'Cattle dewormer bolus'),
  ('Roundup 1L','AGR-RUP1','litre',1, 950, 1300, 12, (SELECT id FROM cats WHERE name='Agrochemicals'),'Glyphosate herbicide'),
  ('Ridomil Gold 250g','AGR-RID250','gram',250, 850, 1200, 10, (SELECT id FROM cats WHERE name='Agrochemicals'),'Fungicide'),
  ('Karate 250ml','AGR-KAR250','ml',250, 680, 950, 15, (SELECT id FROM cats WHERE name='Agrochemicals'),'Insecticide'),
  ('DAP Fertilizer 50kg','FERT-DAP50','kg',50, 4200, 4800, 20, (SELECT id FROM cats WHERE name='Fertilizers'),'Planting fertilizer'),
  ('CAN Fertilizer 50kg','FERT-CAN50','kg',50, 2900, 3400, 20, (SELECT id FROM cats WHERE name='Fertilizers'),'Top dressing'),
  ('Maize Seed H614 2kg','SEED-H614-2','kg',2, 620, 780, 30, (SELECT id FROM cats WHERE name='Seeds'),'Hybrid maize seed'),
  ('Sukuma Wiki Seed 25g','SEED-SW25','gram',25, 120, 200, 40, (SELECT id FROM cats WHERE name='Seeds'),'Collard greens seed'),
  ('Knapsack Sprayer 16L','EQP-SPR16','piece',1, 3200, 4200, 5, (SELECT id FROM cats WHERE name='Equipment'),'Manual sprayer'),
  ('Poultry Drinker 5L','EQP-DRK5','piece',1, 380, 550, 20, (SELECT id FROM cats WHERE name='Equipment'),'Chick drinker'),
  ('Feed Trough 60cm','EQP-FT60','piece',1, 450, 650, 15, (SELECT id FROM cats WHERE name='Equipment'),'Poultry feeder')
ON CONFLICT (sku) DO NOTHING;

-- Opening stock for main branch
INSERT INTO public.product_stock(product_id, branch_id, quantity)
SELECT p.id, b.id,
  CASE WHEN p.unit IN ('kg','litre') THEN 50
       WHEN p.unit IN ('ml','gram') THEN 30
       ELSE 25 END
FROM public.products p
CROSS JOIN (SELECT id FROM public.branches ORDER BY created_at LIMIT 1) b
ON CONFLICT (product_id, branch_id) DO NOTHING;
