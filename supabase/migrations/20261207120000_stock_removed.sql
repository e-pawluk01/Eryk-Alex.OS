-- Removed (Eryk, 7 Dec; mockup v55–56): Remove from stock as Deleted or Given away, with an optional Why.
ALTER TABLE public.stock_items DROP CONSTRAINT stock_items_exit_reason_check;
ALTER TABLE public.stock_items ADD CONSTRAINT stock_items_exit_reason_check
  CHECK (exit_reason IN ('sold', 'kept', 'damaged', 'lost', 'removed', 'refunded', 'deleted', 'given_away'));
ALTER TABLE public.stock_items ADD COLUMN IF NOT EXISTS exit_note text;
