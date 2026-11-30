-- Generate (Eryk, 30 Nov 2026; Stock Payments Prototype v24–29).
--
--   * Items in Generate are Ready, Generating… or Failed.
--   * The AI writes each platform's title and description from the photos ticked "for the AI"
--     (default: the first three) and the item's details. The SKU is given at the same time.
--   * A platform that fails keeps its row with failed = true; Regenerate redoes only those.
--     With nothing failed, the item moves on to Upload.

ALTER TABLE public.stock_items
  ADD COLUMN ai_photos     text[],        -- the photo file names ticked "for the AI"; empty = the first three
  ADD COLUMN generating_at timestamptz;   -- set while the AI is writing (shows Generating…)

-- The AI model used to write listings (the Listings tab's choice).
INSERT INTO public.stock_settings (key, value) VALUES
  ('ai_model', '"google/gemini-2.5-pro"')
ON CONFLICT (key) DO NOTHING;

-- Live updates for listings, so a second device sees Generating… end.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.stock_listings;
  END IF;
END $$;
