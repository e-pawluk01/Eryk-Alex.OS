-- Lost / Turned up (Eryk, 7 Dec; mockup v57–58).
-- shipping_yen: the batch shipping in the site's currency, so a refund in yen is valued exactly.
-- lost_refund_yen: what came back for a lost batch (null = claim open, 0 = no refund); lost_refund_gbp: what that is worth;
-- lost_refund_on: when it came back.
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS shipping_yen integer;
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS lost_refund_yen integer;
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS lost_refund_gbp numeric(10,2);
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS lost_refund_on date;
