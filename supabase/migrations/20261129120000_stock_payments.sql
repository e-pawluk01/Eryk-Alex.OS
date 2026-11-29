-- Payments, bundles, refunds and the Neokyo wallet (Eryk, 27–29 Nov 2026; Stock Payments Prototype).
--
-- How buying works on Neokyo:
--   * Alex logs an order once she has paid for it: its site price in yen and how many
--     pieces it is (a bundle is one order with several pieces). Neokyo adds a flat ¥350
--     to every order.
--   * One bank payment (purchase + non-GBP fee + 50p fee) can cover several orders.
--     The three lines are typed once, on the payment, when the bank stops showing it
--     as pending ("Confirm"). They are split between the payment's orders by each
--     order's yen, and a bundle's share evenly between its pieces.
--   * A cancelled order is refunded by Neokyo into its wallet, in yen. Its items become
--     Refunded; their share of the bank fees is the loss.
--   * The wallet can be topped up by card (its own payment, no batch).

CREATE TABLE public.stock_payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id      uuid REFERENCES public.stock_batches(id),   -- empty for a wallet top-up
  kind          text NOT NULL DEFAULT 'card' CHECK (kind IN ('card', 'wallet', 'topup')),
  paid_on       date NOT NULL DEFAULT current_date,
  yen           integer,                                    -- top-up: the yen that went into the wallet
  paid          numeric(10,2),                              -- the bank's three lines; empty until confirmed
  non_gbp_fee   numeric(10,2),
  purchase_fee  numeric(10,2),
  wallet_gbp    numeric(10,2),                              -- paid from the wallet: what that yen had cost in £
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_payments_batch_idx ON public.stock_payments (batch_id);

ALTER TABLE public.stock_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Eryk and Alex can manage stock payments" ON public.stock_payments TO authenticated
  USING ((auth.jwt() ->> 'email') = ANY (ARRAY['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com']))
  WITH CHECK ((auth.jwt() ->> 'email') = ANY (ARRAY['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com']));

ALTER TABLE public.stock_items
  ADD COLUMN payment_id uuid REFERENCES public.stock_payments(id),
  ADD COLUMN site_yen   integer,                     -- the order's site price in yen (a bundle: the whole order's)
  ADD COLUMN order_ref  uuid,                        -- the pieces of one order share this
  ADD COLUMN pieces     integer NOT NULL DEFAULT 1,  -- how many pieces the order is
  ADD COLUMN piece      integer NOT NULL DEFAULT 1;  -- which one this is ("2 of 3")
CREATE INDEX stock_items_payment_idx ON public.stock_items (payment_id);

-- Refunded: a new way for an item to leave stock.
ALTER TABLE public.stock_items DROP CONSTRAINT stock_items_status_check;
ALTER TABLE public.stock_items ADD CONSTRAINT stock_items_status_check
  CHECK (status IN ('paid', 'in_transit', 'to_check', 'prep', 'photos', 'generate',
                    'upload', 'live', 'taken_down', 'sold',
                    'kept', 'damaged', 'lost', 'removed', 'refunded'));
ALTER TABLE public.stock_items DROP CONSTRAINT stock_items_exit_reason_check;
ALTER TABLE public.stock_items ADD CONSTRAINT stock_items_exit_reason_check
  CHECK (exit_reason IN ('sold', 'kept', 'damaged', 'lost', 'removed', 'refunded'));

-- What was already in the Neokyo wallet before the app started tracking it.
-- gbp empty = not known: the app estimates it from the yen.
INSERT INTO public.stock_settings (key, value) VALUES
  ('neokyo_wallet_start', '{"yen": 0, "gbp": null}')
ON CONFLICT (key) DO NOTHING;
