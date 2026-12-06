-- Add payment term support to purchase_orders
ALTER TABLE public.purchase_orders
  ADD COLUMN payment_type text DEFAULT 'paid_on_delivery',
  ADD COLUMN payment_period int DEFAULT 0,
  ADD COLUMN due_date date;
