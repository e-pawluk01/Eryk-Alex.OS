-- Wholesale batch statuses (Eryk, 30 Nov 2026; Stock Payments Prototype v17).
--
--   * A Wholesale (Fleek) batch is one bundle. It doesn't collect: it goes Pending → Ready to ship
--     → Shipped → Arrived, as the Fleek app shows, then Checked after the arrival check.
--   * Superbuy's price is typed in yuan; its label says "yuan" instead of "CN¥".

ALTER TABLE public.stock_batches DROP CONSTRAINT stock_batches_status_check;
ALTER TABLE public.stock_batches ADD CONSTRAINT stock_batches_status_check
  CHECK (status IN ('pending', 'ready', 'collecting', 'shipped', 'arrived', 'checked', 'lost'));

-- Fleek batches already made were opened as Collecting: they're Pending.
UPDATE public.stock_batches SET status = 'pending' WHERE proxy = 'Fleek' AND status = 'collecting';

UPDATE public.stock_settings
SET value = (SELECT jsonb_agg(CASE WHEN x ->> 'currency' = 'CN¥' THEN jsonb_set(x, '{currency}', '"yuan"') ELSE x END) FROM jsonb_array_elements(value) x),
    updated_at = now()
WHERE key = 'sources';
