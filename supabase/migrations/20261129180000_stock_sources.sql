-- Sources (Eryk, 29 Nov 2026; Stock Payments Prototype v12–16).
--
--   * Stock comes from proxies (Imported: Neokyo, Superbuy) and wholesale sellers (Wholesale: Fleek).
--     More can be added in Stock settings → Buying, so the list lives in a setting.
--   * A batch belongs to one source (stock_batches.proxy holds its name). Batch numbers stay one
--     count across every source.
--   * Item codes carry the source's ID code: NK9-001, SB10-001, FL11-001. Codes already given
--     (2-001 ...) become NK2-001; there are no photo folders yet, so nothing else needs renaming.
--   * "Bought online" is renamed One-off in the app; it stays 'online' in the data.

-- Wholesale: a new way stock comes in.
ALTER TABLE public.stock_items DROP CONSTRAINT stock_items_source_check;
ALTER TABLE public.stock_items ADD CONSTRAINT stock_items_source_check
  CHECK (source IN ('imported', 'wholesale', 'online', 'donated'));

-- Item codes may now start with a source's ID code (1–4 capital letters) before the batch number.
CREATE OR REPLACE FUNCTION public.stock_next_code(prefix text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.jwt() ->> 'email', '') <> ALL (ARRAY['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com']) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF prefix !~ '^([A-Z]{0,4}[0-9]+|O|D)-$' THEN
    RAISE EXCEPTION 'Not an item-code prefix: %', prefix;
  END IF;
  RETURN public.generate_next_sku(prefix);
END;
$$;

-- Existing batch-item codes (all Neokyo so far) get the NK prefix, and their counters move with them,
-- so the next code in a batch carries on (NK2-004 after NK2-003).
UPDATE public.stock_items SET code = 'NK' || code WHERE code ~ '^[0-9]+-';
INSERT INTO public.sku_sequences (prefix, last_number)
  SELECT 'NK' || prefix, last_number FROM public.sku_sequences WHERE prefix ~ '^[0-9]+-$'
ON CONFLICT (prefix) DO UPDATE SET last_number = GREATEST(public.sku_sequences.last_number, EXCLUDED.last_number);

-- The sources. kind: imported | wholesale. where: what the "bought from" field is called.
-- options: the Marketplace dropdown (empty = a text field). currency: what the site price is typed in.
INSERT INTO public.stock_settings (key, value) VALUES
  ('sources', '[
    {"name": "Neokyo",   "kind": "imported",  "code": "NK", "currency": "¥",   "where": "Marketplace", "colour": "#7c8cf0", "options": ["Mercari", "Yahoo Auctions", "Rakuma", "Rakuten", "Amazon JP"]},
    {"name": "Superbuy", "kind": "imported",  "code": "SB", "currency": "CN¥", "where": "Marketplace", "colour": "#e8955a", "options": ["Taobao", "Weidian", "1688", "Tmall"]},
    {"name": "Fleek",    "kind": "wholesale", "code": "FL", "currency": "£",   "where": "Seller",      "colour": "#a3d36a", "options": []}
  ]')
ON CONFLICT (key) DO NOTHING;
