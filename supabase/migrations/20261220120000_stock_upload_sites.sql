-- Upload, per site (Eryk, 20 Dec; mockup v104–105): each site's state while the item waits in Upload.
-- {"<platform id>": {"st": "draft" | "up", "link": "..."}}. Read by Uploaded, which takes the "up" sites live.
ALTER TABLE public.stock_items ADD COLUMN IF NOT EXISTS upload_sites jsonb NOT NULL DEFAULT '{}'::jsonb;
