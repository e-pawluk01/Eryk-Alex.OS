-- Fleek Order refunded (Eryk, 7 Dec; mockup v59–60): £ back to the card.
-- A full refund closes the batch as Refunded and keeps what came back (refund_gbp, refund_on).
ALTER TABLE public.stock_batches DROP CONSTRAINT stock_batches_status_check;
ALTER TABLE public.stock_batches ADD CONSTRAINT stock_batches_status_check
  CHECK (status IN ('pending', 'collecting', 'shipped', 'arrived', 'checked', 'lost', 'refunded'));
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS refund_gbp numeric(10,2);
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS refund_on date;
