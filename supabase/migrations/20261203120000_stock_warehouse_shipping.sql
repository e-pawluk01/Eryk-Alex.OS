-- Warehouse shipping (Alex via Eryk, 3 Dec 2026; Stock Payments Prototype v40–43).
--
--   * Usually an order's site price includes shipping to the warehouse. When it doesn't, the bill only
--     comes after the order arrives there. Add stock has a tick, "Shipping to the warehouse included";
--     unticked, the order's items are flagged until the bill is typed in (a gold streak in the list,
--     a Shipping due pill on the item).
--   * The bill is its own card payment (stock_payments.ship_order = the order it's for), confirmed with
--     the bank's lines like any other, and split evenly between the order's pieces (stock_items.wh_ship).

ALTER TABLE public.stock_items
  ADD COLUMN wh_ship_due boolean NOT NULL DEFAULT false,  -- waiting for its warehouse shipping bill
  ADD COLUMN wh_ship     numeric(10,2);                   -- its share of that bill, once confirmed

ALTER TABLE public.stock_payments
  ADD COLUMN ship_order uuid;                             -- a warehouse shipping bill: the order it's for
