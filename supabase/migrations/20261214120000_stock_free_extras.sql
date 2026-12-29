-- Free extras (Eryk, 14 Dec): an item that came free in a batch. £0, its own code (FL3-E1), pure profit;
-- it doesn't share the batch's costs. was_code keeps the code it had if it was first added as a paid piece.
ALTER TABLE public.stock_items ADD COLUMN IF NOT EXISTS free boolean NOT NULL DEFAULT false;
ALTER TABLE public.stock_items ADD COLUMN IF NOT EXISTS was_code text;
-- A batch's order number: optional, several batches can share one.
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS order_no text;
