-- Listing links (Eryk, 15 Dec): the link of each listing, per platform. Pasted at Upload or in the platform pop-up.
ALTER TABLE public.stock_item_platforms ADD COLUMN IF NOT EXISTS link text;
