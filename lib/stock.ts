// The new stock tables (supabase/migrations/20261124120000_stock_tables.sql).
import { LISTING_MODELS, isListingModelId } from "./listing-models";
// Runs alongside the Google Sheet: nothing here reads or writes the sheet.
import { supabase } from "@/lib/supabase";
import { timings } from "@/lib/listing-ladder";
import { compressImage } from "./compress-image";
import { folderToSku, itemFolder } from "./photos";

export type ItemStatus =
  | "paid" | "in_transit" | "to_check" | "prep" | "photos" | "generate"
  | "upload" | "live" | "taken_down" | "sold"
  | "kept" | "damaged" | "lost" | "removed" | "refunded";

/** How an item came in. "online" shows as One-off in the app. */
export type Source = "imported" | "wholesale" | "online" | "donated";

/**
 * Where stock is bought (Eryk, 29 Nov): proxies under Imported, sellers under Wholesale. Edited in Stock settings → Buying.
 * A source keeps one colour; only the batch number changes. New item codes start with its code (NK9-001).
 */
export interface StockSource {
  name: string;
  kind: "imported" | "wholesale";
  code: string;
  currency: string;
  where: "Marketplace" | "Seller";
  colour: string;
  options: string[];
}
export const DEFAULT_SOURCES: StockSource[] = [
  { name: "Neokyo", kind: "imported", code: "NK", currency: "¥", where: "Marketplace", colour: "#7c8cf0", options: ["Mercari", "Yahoo Auctions", "Rakuma", "Rakuten", "Amazon JP"] },
  { name: "Superbuy", kind: "imported", code: "SB", currency: "yuan", where: "Marketplace", colour: "#e8955a", options: ["Taobao", "Weidian", "1688", "Tmall"] },
  { name: "Fleek", kind: "wholesale", code: "FL", currency: "£", where: "Seller", colour: "#f2c94c", options: [] },
];
/** Colours for sources added later, in turn. */
export const SOURCE_COLOURS = ["#7c8cf0", "#e8955a", "#a3d36a", "#5fb7e8", "#e87ab0", "#c4a46a"];
/** A batch's source (its proxy column holds the name). */
export const sourceOf = (b: Pick<StockBatch, "proxy">, data: Pick<StockData, "settings">) =>
  data.settings.sources.find((x) => x.name === b.proxy) ?? { name: b.proxy, kind: "imported", code: "", currency: "¥", where: "Marketplace", colour: "#8a8f98", options: [] } as StockSource;

export interface StockBatch {
  id: string;
  number: number;
  proxy: string;
  /** pending: Wholesale only (a Fleek bundle until it ships). collecting: Imported only. */
  status: "pending" | "collecting" | "shipped" | "arrived" | "checked" | "lost" | "refunded";
  started_on: string;
  shipped_on: string | null;
  arrived_on: string | null;
  lost_on: string | null;
  shipping_paid: number | null;
  shipping_non_gbp_fee: number | null;
  shipping_purchase_fee: number | null;
  carrier: string | null;
  tracking: string | null;
  customs: number | null;
  other_costs: number | null;
  /** Batch shipping in the site's currency (Eryk, 7 Dec), so a refund in yen is valued exactly. */
  shipping_yen: number | null;
  /** A lost batch's refund: null = claim open, 0 = no refund. Imported: yen into the wallet; Wholesale: £. */
  lost_refund_yen: number | null;
  lost_refund_gbp: number | null;
  lost_refund_on: string | null;
  /** Fleek: a full refund back to the card (Eryk, 7 Dec). */
  refund_gbp: number | null;
  refund_on: string | null;
  /** The order number (Eryk, 14 Dec): optional, several batches can share one. */
  order_no: string | null;
}
const BATCH_COLS = "id, number, proxy, status, started_on, shipped_on, arrived_on, lost_on, shipping_paid, shipping_non_gbp_fee, shipping_purchase_fee, carrier, tracking, customs, other_costs, shipping_yen, lost_refund_yen, lost_refund_gbp, lost_refund_on, refund_gbp, refund_on, order_no";

export interface StockCategory {
  id: string;
  name: string;
  sku_code: string;
  measurements: string[];
  active: boolean;
}

export interface StockItem {
  id: string;
  code: string;
  sku: string | null;
  source: Source;
  batch_id: string | null;
  name: string;
  brand: string | null;
  category_id: string | null;
  bought_on: string | null;
  link: string | null;
  notes: string | null;
  date_added: string | null;
  floor_price: number | null;
  /** What the bank charged for it in £ (the purchase line), not the price shown on the site. */
  paid: number | null;
  /** The bank's "non-GBP" fee line (2.99%). */
  non_gbp_fee: number | null;
  /** The bank's "non-GBP purchase fee" line (50p). */
  purchase_fee: number | null;
  item_cost: number | null;
  current_price: number | null;
  listed_price: number | null;
  est_sale: number | null;
  /** Live: the last ladder step done (empty = new), when, on hold, and when it went down everywhere (the clock stops). */
  /** Warehouse shipping: still waiting for the bill (site price didn't include it), and its share once confirmed. */
  wh_ship_due: boolean;
  wh_ship: number | null;
  stage: "1" | "2" | "3" | "floor" | null;
  stage_date: string | null;
  on_hold: boolean;
  paused_on: string | null;
  needs_steam: boolean; steam_done: boolean;
  needs_repair: boolean; repair_done: boolean;
  needs_measure: boolean; measure_done: boolean;
  size: string | null;
  condition: string | null;
  /** {"Pit to pit": "46", ...} in inches, as typed */
  measurements: Record<string, string>;
  kept_by: "Eryk" | "Alex" | null;
  /** Who has the piece at home (Eryk's sketch, 26 Nov). Empty until set. */
  location: "Eryk" | "Alex" | null;
  invoice_paid: boolean | null;
  /** Imported: the bank payment it was bought with, its order's site price in yen, and its place in a bundle. */
  payment_id: string | null;
  site_yen: number | null;
  order_ref: string | null;
  /** Came free in the batch (Eryk, 14 Dec): £0, code like FL3-E1, takes no share of the costs. was_code: its paid code, to go back to. */
  free: boolean;
  was_code: string | null;
  /** Upload, per site (Eryk, 20 Dec): drafted or uploaded, and the link. Uploaded takes them all live. */
  upload_sites: Record<string, UploadSite>;
  pieces: number;
  piece: number;
  /** Generate: the photo file names ticked "for the AI" (empty = the first three), and when the AI started writing. */
  ai_photos: string[] | null;
  generating_at: string | null;
  damaged_where: "warehouse" | "arrival" | null;
  refund: number | null;
  exit_date: string | null;
  /** Why it left: sold, kept, damaged, lost, refunded, deleted, given_away. */
  exit_reason: string | null;
  /** Remove from stock: the optional Why (Eryk, 7 Dec). */
  exit_note: string | null;
  status: ItemStatus;
  created_at: string;
  /** When it last changed status (from the log), for the Since column. */
  status_since: string;
}

export const STATUS_LABEL: Record<ItemStatus, string> = {
  paid: "Paid", in_transit: "In transit", to_check: "To check", prep: "Prep", photos: "Photos",
  generate: "Generate", upload: "Upload", live: "Live", taken_down: "Taken down", sold: "Sold",
  kept: "Kept", damaged: "Damaged", lost: "Lost", removed: "Removed", refunded: "Refunded",
};

// Colours from the mockup (the Analytics palette).
export const STATUS_COLOUR: Record<ItemStatus, string> = {
  paid: "#8a8f98", in_transit: "#2bb3c0", to_check: "#e8c547", prep: "#d55181", photos: "#3987e5",
  generate: "#9085e9", upload: "#d95926", live: "#199e70", taken_down: "#e66767", sold: "#c9c9c9",
  // Removed statuses each have their own colour (Eryk, 7 Dec; mockup v55)
  kept: "#9085e9", damaged: "#e66767", lost: "#d95926", removed: "#8a8f98", refunded: "#fca5a5",
};

export const EXITS: ItemStatus[] = ["sold", "kept", "damaged", "lost", "removed", "refunded"];

// The filter line, in the mockup's order. Upload also holds Taken down.
export const GROUPS = [
  { key: "Live", colour: STATUS_COLOUR.live, statuses: ["live"] },
  { key: "Orders", colour: STATUS_COLOUR.paid, statuses: ["paid", "in_transit", "to_check"] },
  { key: "Prep", colour: STATUS_COLOUR.prep, statuses: ["prep"] },
  { key: "Photos", colour: STATUS_COLOUR.photos, statuses: ["photos"] },
  { key: "Generate", colour: STATUS_COLOUR.generate, statuses: ["generate"] },
  { key: "Upload", colour: STATUS_COLOUR.upload, statuses: ["upload", "taken_down"] },
  { key: "Sold", colour: STATUS_COLOUR.sold, statuses: ["sold"] },
] as const satisfies readonly { key: string; colour: string; statuses: ItemStatus[] }[];
export type GroupKey = (typeof GROUPS)[number]["key"];

/** In stock = from arrival until it leaves (not while paid or in transit). */
/** Physically with Eryk or Alex: arrived and checked, not yet gone. Location shows only for these. */
export const atHome = (it: StockItem) => !["paid", "in_transit", "to_check"].includes(it.status) && !EXITS.includes(it.status);

/** Behind the bin (mockup REMOVED): everything that left stock except a sale. */
export const REMOVED: ItemStatus[] = ["removed", "kept", "damaged", "lost", "refunded"];

/** Removed as Deleted or Given away (both are status "removed"); the others say their status. */
export const exitLabel = (it: StockItem) =>
  it.status === "removed" ? (it.exit_reason === "given_away" ? "Given away" : "Deleted") : STATUS_LABEL[it.status];
export const exitColour = (it: StockItem) => (it.status === "removed" && it.exit_reason === "given_away" ? "#2bb3c0" : STATUS_COLOUR[it.status]);

/** The Why column: never repeats the status (Eryk, 7 Dec). */
export const whyOf = (it: StockItem) =>
  it.status === "kept" ? (it.kept_by ? `By ${it.kept_by}` : null)
  : it.status === "damaged" ? (it.damaged_where === "warehouse" ? "At the warehouse" : "On arrival")
  : it.exit_note;

/** What leaving cost: Deleted / Given away lose the item's cost (none for donated); Damaged on arrival loses its cost less any refund. */
export const lossOf = (it: StockItem) =>
  it.status === "removed" ? (it.source === "donated" ? 0 : it.item_cost ?? 0)
  : it.status === "damaged" && it.damaged_where !== "warehouse" ? Math.max(0, (it.item_cost ?? 0) - (it.refund ?? 0))
  : 0;

/**
 * Remove from stock (mockup v56): Deleted or Given away go in the bin; Kept leaves with who kept it, and the invoice
 * goes to them (sendInvoice afterwards).
 */
export async function removeItem(it: StockItem, how: "deleted" | "given_away" | "kept", why: string, by?: "Eryk" | "Alex") {
  const note = why.trim() || null;
  const patch = how === "kept"
    ? { status: "kept", kept_by: by, invoice_paid: false, exit_reason: "kept", exit_date: todayIso(), exit_note: note }
    : { status: "removed", exit_reason: how, exit_date: todayIso(), exit_note: note };
  const { error } = await supabase.from("stock_items").update(patch).eq("id", it.id).eq("status", it.status);
  if (error) throw error;
}

/** Restore: back to the status it had before it left (from its history), and its exit cleared. */
export async function restoreItem(it: StockItem) {
  const { data, error } = await supabase.from("stock_log").select("from_value").eq("item_id", it.id).eq("what", "status").eq("to_value", it.status)
    .order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  const back = (data?.[0]?.from_value as ItemStatus | undefined) ?? "prep";
  const { error: e2 } = await supabase.from("stock_items").update({ status: back, exit_reason: null, exit_date: null, exit_note: null, kept_by: null, invoice_paid: null })
    .eq("id", it.id).eq("status", it.status);
  if (e2) throw e2;
  return STATUS_LABEL[back];
}

export const inStock = (it: StockItem) => !["paid", "in_transit"].includes(it.status) && !EXITS.includes(it.status);

// One colour per batch number, cycling (the mockup's batch pills).
const BATCH_COLOURS = ["#c4a46a", "#a3d36a", "#e8955a", "#5fb7e8", "#e87ab0", "#7c8cf0"];
export const batchColour = (n: number) => BATCH_COLOURS[(n - 1) % BATCH_COLOURS.length];

export const gbp = (n: number) => `£${n.toFixed(2)}`;

/** One bank payment for one or more orders (or a wallet top-up). The three lines are empty until confirmed. */
export interface StockPayment {
  id: string;
  batch_id: string | null;
  kind: "card" | "wallet" | "topup";
  paid_on: string;
  yen: number | null;
  paid: number | null;
  non_gbp_fee: number | null;
  purchase_fee: number | null;
  wallet_gbp: number | null;
  /** A warehouse shipping bill: the order it's for (empty for every other payment). */
  ship_order: string | null;
  created_at: string;
}
const PAYMENT_COLS = "id, batch_id, kind, paid_on, yen, paid, non_gbp_fee, purchase_fee, wallet_gbp, ship_order, created_at";

/** A sale, for a batch's return (what has come back so far). */
/** A sale (returned ones aren't loaded). In a bundle, sold_price/fees/shipping are this item's share. */
export interface StockSale { id: string; item_id: string; sold_price: number; fees: number | null; shipping: number | null; platform_id: string | null; how_sold: string | null; bundle_id: string | null; bundle_code: string | null; sold_on: string }

/** One platform's listing for an item, written at Generate (failed = the AI didn't manage it). */
export interface StockListing { item_id: string; platform: string; title: string | null; description: string | null; failed: boolean }

/** A selling platform (Vinted, Depop, eBay). */
export interface StockPlatform { id: string; name: string; prompt: string | null; template: { format?: string } | null }

/** Stage timings: days to sell to start with, and each step as a share of it (Settings → Selling). */
export interface StageTimings { start_days: number; stage1: number; stage2: number; stage3: number; checkin: number; floor_check: number }
export const DEFAULT_TIMINGS: StageTimings = { start_days: 28, stage1: 1, stage2: 0.5, stage3: 0.5, checkin: 1, floor_check: 2 };
/** Price suggestions: how far each step drops the price from the listed price towards the floor (1 = the floor). */
export interface PriceSuggestions { s2_interest: number; s2_none: number; s3_interest: number; s3_none: number }
export const DEFAULT_SUGGESTIONS: PriceSuggestions = { s2_interest: 0.25, s2_none: 1 / 3, s3_interest: 0.5, s3_none: 1 };

/** Where an item is up right now (one row per platform; a reupload is a new row). */
export interface StockUp { id: string; item_id: string; platform_id: string; up_on: string; link: string | null }

export interface StockData {
  up: StockUp[];
  platforms: StockPlatform[];
  listings: StockListing[];
  items: StockItem[];
  batches: StockBatch[];
  categories: StockCategory[];
  payments: StockPayment[];
  sales: StockSale[];
  settings: { floorMarkup: number; conditions: string[]; walletStart: { yen: number; gbp: number | null }; sources: StockSource[]; startDays: number; timings: StageTimings; suggestions: PriceSuggestions; aiModel: string };
}

export async function loadStock(): Promise<StockData> {
  const [items, batches, categories, log, settings, payments, sales, listings, platforms, up] = await Promise.all([
    supabase.from("stock_items").select("id, code, sku, source, batch_id, name, brand, category_id, bought_on, link, notes, date_added, floor_price, paid, non_gbp_fee, purchase_fee, item_cost, current_price, status, created_at, needs_steam, steam_done, needs_repair, repair_done, needs_measure, measure_done, size, condition, measurements, kept_by, location, invoice_paid, damaged_where, refund, exit_date, exit_reason, exit_note, payment_id, site_yen, order_ref, pieces, piece, free, was_code, upload_sites, ai_photos, generating_at, listed_price, est_sale, stage, stage_date, on_hold, paused_on, wh_ship_due, wh_ship").order("created_at", { ascending: false }),
    supabase.from("stock_batches").select(BATCH_COLS).order("number"),
    supabase.from("stock_categories").select("id, name, sku_code, measurements, active").order("name"),
    supabase.from("stock_log").select("item_id, created_at").eq("what", "status").not("item_id", "is", null).order("created_at", { ascending: false }),
    supabase.from("stock_settings").select("key, value").in("key", ["floor_markup", "conditions", "neokyo_wallet_start", "sources", "stage_timings", "price_suggestions", "ai_model"]),
    supabase.from("stock_payments").select(PAYMENT_COLS).order("created_at"),
    supabase.from("stock_sales").select("id, item_id, sold_price, fees, shipping, platform_id, how_sold, bundle_id, sold_on, stock_bundles(code)").is("returned_on", null),
    supabase.from("stock_listings").select("item_id, title, description, failed, stock_platforms(name)"),
    supabase.from("stock_platforms").select("id, name, prompt, template").eq("active", true).order("created_at"),
    supabase.from("stock_item_platforms").select("id, item_id, platform_id, up_on, link").is("down_on", null),
  ]);
  const err = items.error || batches.error || categories.error || log.error || settings.error || payments.error || sales.error || listings.error || platforms.error || up.error;
  if (err) throw err;

  const lastChange = new Map<string, string>();
  for (const l of log.data ?? []) if (!lastChange.has(l.item_id)) lastChange.set(l.item_id, l.created_at);

  return {
    up: (up.data ?? []) as StockUp[],
    platforms: (platforms.data ?? []) as StockPlatform[],
    listings: (listings.data ?? []).map((l: any) => ({ item_id: l.item_id, platform: l.stock_platforms?.name ?? "", title: l.title, description: l.description, failed: l.failed })),
    items: (items.data ?? []).map((it) => ({ ...it, status_since: lastChange.get(it.id) ?? it.created_at }) as StockItem),
    batches: (batches.data ?? []) as StockBatch[],
    categories: (categories.data ?? []) as StockCategory[],
    payments: (payments.data ?? []) as StockPayment[],
    sales: (sales.data ?? []).map((x: any) => ({ id: x.id, item_id: x.item_id, platform_id: x.platform_id, how_sold: x.how_sold, bundle_id: x.bundle_id, bundle_code: x.stock_bundles?.code ?? null, sold_on: x.sold_on,
      sold_price: Number(x.sold_price), fees: x.fees == null ? null : Number(x.fees), shipping: x.shipping == null ? null : Number(x.shipping) })),
    settings: {
      floorMarkup: Number(settings.data?.find((r) => r.key === "floor_markup")?.value ?? 0.3),
      conditions: (settings.data?.find((r) => r.key === "conditions")?.value as string[]) ?? ["New with tags", "Like new", "Very good", "Good"],
      walletStart: (settings.data?.find((r) => r.key === "neokyo_wallet_start")?.value as { yen: number; gbp: number | null }) ?? { yen: 0, gbp: null },
      sources: (settings.data?.find((r) => r.key === "sources")?.value as StockSource[]) ?? DEFAULT_SOURCES,
      startDays: Number((settings.data?.find((r) => r.key === "stage_timings")?.value as any)?.start_days ?? 28),
      timings: { ...DEFAULT_TIMINGS, ...((settings.data?.find((r) => r.key === "stage_timings")?.value as Partial<StageTimings>) ?? {}) },
      suggestions: { ...DEFAULT_SUGGESTIONS, ...((settings.data?.find((r) => r.key === "price_suggestions")?.value as Partial<PriceSuggestions>) ?? {}) },
      aiModel: ((m) => (isListingModelId(m) ? m : LISTING_MODELS[0].id))(String(settings.data?.find((r) => r.key === "ai_model")?.value ?? "")),
    },
  };
}

/** Save one Stock settings value (AI model, floor markup, stage timings, price suggestions). */
export async function saveSetting(key: string, value: unknown) {
  const { error } = await supabase.from("stock_settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/** A platform's prompt: the writing style, and the listing layout with its {placeholders}. Empty = the built-in one. */
export async function savePlatformPrompt(id: string, style: string, format: string) {
  const { error } = await supabase.from("stock_platforms").update({ prompt: style.trim() || null, template: format.trim() ? { format } : {} }).eq("id", id);
  if (error) throw error;
}

/** Add a selling platform (or bring back one that was removed, with its prompt). */
export async function addPlatform(name: string) {
  const { data: had } = await supabase.from("stock_platforms").select("id").ilike("name", name).maybeSingle();
  const { error } = had ? await supabase.from("stock_platforms").update({ active: true }).eq("id", had.id)
    : await supabase.from("stock_platforms").insert({ name });
  if (error) throw error;
}

/** Remove a selling platform: hidden, not deleted, so past sales keep their platform. */
export async function removePlatform(id: string) {
  const { error } = await supabase.from("stock_platforms").update({ active: false }).eq("id", id);
  if (error) throw error;
}

/** A category's measurement list (Settings → Items). */
export async function saveMeasurements(categoryId: string, list: string[]) {
  const { error } = await supabase.from("stock_categories").update({ measurements: list }).eq("id", categoryId);
  if (error) throw error;
}

/** Save the sources list (Stock settings → Buying). */
export async function saveSources(list: StockSource[]) {
  const { error } = await supabase.from("stock_settings").upsert({ key: "sources", value: list, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/** A source's collecting batch; opens one with the next number (one count across all sources) if there isn't one. */
export async function collectingBatch(source = "Neokyo"): Promise<StockBatch> {
  const { data, error } = await supabase.from("stock_batches").select(BATCH_COLS)
    .eq("status", "collecting").eq("proxy", source).order("number").limit(1).maybeSingle();
  if (error) throw error;
  if (data) return data as StockBatch;
  return newBatch(source);
}

/** Opens a new batch for a source with the next number (one count across all sources). */
export async function newBatch(source: string, status: StockBatch["status"] = "collecting"): Promise<StockBatch> {
  const { data: last } = await supabase.from("stock_batches").select("number").order("number", { ascending: false }).limit(1).maybeSingle();
  const { data: made, error: makeErr } = await supabase.from("stock_batches")
    .insert({ number: (last?.number ?? 0) + 1, proxy: source, status }).select(BATCH_COLS).single();
  if (makeErr) {
    // Someone else took that number at the same moment: try the next one.
    if (makeErr.code === "23505") return newBatch(source, status);
    throw makeErr;
  }
  return made as StockBatch;
}

export interface NewItem {
  source: Source;
  name: string;
  brand: string;
  category_id: string | null;
  // Imported
  paid?: number | null;
  non_gbp_fee?: number | null;
  purchase_fee?: number | null;
  bought_on?: string;
  link?: string;
  // Bought online
  item_cost?: number | null;
  // Bought online / donated
  needs?: { steam: boolean; repair: boolean; measure: boolean };
}

const today = () => new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd, local

/** Saves one item and returns its new code (1-001, O-001, D-001). */
export async function addItem(n: NewItem): Promise<string> {
  const batch = n.source === "imported" ? await collectingBatch() : null;
  const prefix = batch ? `${batch.number}-` : n.source === "online" ? "O-" : "D-";
  const { data: code, error: codeErr } = await supabase.rpc("stock_next_code", { prefix });
  if (codeErr || !code) throw codeErr ?? new Error("Couldn't get the next code.");

  const blank = (s?: string) => (s && s.trim() ? s.trim() : null);
  const row = n.source === "imported"
    ? { status: "paid", batch_id: batch!.id, paid: n.paid ?? null, non_gbp_fee: n.non_gbp_fee ?? null, purchase_fee: n.purchase_fee ?? null, bought_on: blank(n.bought_on), link: blank(n.link) }
    : {
        status: "prep",
        item_cost: n.source === "donated" ? 0 : n.item_cost ?? null,
        bought_on: n.source === "online" ? blank(n.bought_on) : null,
        date_added: today(),
        needs_steam: !!n.needs?.steam, needs_repair: !!n.needs?.repair, needs_measure: !!n.needs?.measure,
      };

  const { error } = await supabase.from("stock_items").insert({
    code, source: n.source, name: n.name.trim(), brand: blank(n.brand), category_id: n.category_id, ...row,
  });
  if (error) throw error;
  return code as string;
}

// ---------- batches ----------

/**
 * What a batch has cost so far: what was paid for its items and their bank fees, plus shipping and its fees once shipped.
 * Refunded items don't count (their fees show as "Lost to refunds"). While a card payment is waiting to be
 * confirmed, its items' share is an estimate (est: true), shown as ~ in grey.
 */
export function batchTotals(b: StockBatch, data: StockData) {
  // Neokyo: a refunded order's cost moves into the wallet. Fleek: it stays, and the refund comes back to the card (batchReturn).
  const all = data.items.filter((i) => i.batch_id === b.id), its = sourceOf(b, data).kind === "wholesale" ? all : all.filter((i) => i.status !== "refunded");
  const share = (i: StockItem) => itemShare(i, data);
  const sum = (f: (x: ReturnType<typeof itemShare>) => number) => its.reduce((a, i) => a + f(share(i)), 0);
  const prices = sum((x) => x.paid), nonGbpFees = sum((x) => x.nonGbp), purchaseFees = sum((x) => x.purchase);
  const shipping = (b.shipping_paid ?? 0) + (b.shipping_non_gbp_fee ?? 0) + (b.shipping_purchase_fee ?? 0);
  const ws = its.map((i) => shipShare(i, data)), whShip = ws.reduce((a, x) => a + x.gbp, 0);
  const est = all.some((i) => share(i).est) || ws.some((x) => x.est);
  return { count: its.length, prices, nonGbpFees, purchaseFees, whShip, est, total: prices + nonGbpFees + purchaseFees + whShip + shipping };
}

// ---------- payments, bundles, refunds and the wallet (Eryk, 27–29 Nov) ----------

/** Neokyo adds a flat ¥350 to every order. */
export const NEOKYO_ORDER_FEE = 350;
/** For estimates only, until the bank's lines are in: about ¥200 to £1 including Neokyo's card charge (Batch 2's real payment, 29 Nov). */
export const YEN_PER_GBP = 200;

/** For estimates only: about how much of each currency £1 buys, card charges included. Others wait for the bank's lines. */
const PER_GBP: Record<string, number> = { "¥": YEN_PER_GBP, "CN¥": 9.6, yuan: 9.6 };

/** The source an item's batch belongs to. */
const itemSource = (i: StockItem, data: StockData) => { const b = data.batches.find((x) => x.id === i.batch_id); return b ? sourceOf(b, data) : undefined; };

/**
 * This piece's share of its order, in the site's currency (site_yen holds the site price; yen for Neokyo).
 * Neokyo adds its ¥350 per order; a bundle is split evenly.
 */
export const pieceYen = (i: StockItem, data: StockData) => i.free ? 0 :
  ((i.site_yen ?? 0) + ((itemSource(i, data)?.name ?? "Neokyo") === "Neokyo" ? NEOKYO_ORDER_FEE : 0)) / Math.max(1, i.pieces);

/** An item's purchase and two bank fees: as saved, or (card payment not confirmed yet) estimated from its yen. */
export function itemShare(i: StockItem, data: StockData) {
  const p = i.payment_id ? data.payments.find((x) => x.id === i.payment_id) : undefined;
  if (p && p.kind === "card" && p.paid == null && i.site_yen != null) {
    const its = data.items.filter((x) => x.payment_id === p.id), yen = its.reduce((a, x) => a + pieceYen(x, data), 0);
    const rate = PER_GBP[itemSource(i, data)?.currency ?? "¥"];
    const w = yen ? pieceYen(i, data) / yen : 0, P = rate ? yen / rate : 0;
    return { paid: P * w, nonGbp: P * 0.0299 * w, purchase: 0.5 * w, est: true };
  }
  return { paid: i.paid ?? 0, nonGbp: i.non_gbp_fee ?? 0, purchase: i.purchase_fee ?? 0, est: false };
}

/** A payment's orders (a bundle counts once), its items, its £ (estimated until confirmed) and whether it's still waiting. */
export function paymentSummary(p: StockPayment, data: StockData) {
  if (p.ship_order) {
    const its = data.items.filter((i) => i.order_ref === p.ship_order), waiting = p.kind === "card" && p.paid == null;
    const total = waiting ? its.reduce((a, i) => a + shipShare(i, data).gbp, 0) : p.kind === "wallet" ? (p.wallet_gbp ?? 0) : (p.paid ?? 0) + (p.non_gbp_fee ?? 0) + (p.purchase_fee ?? 0);
    return { items: its, orders: 1, total, waiting };
  }
  const its = data.items.filter((i) => i.payment_id === p.id);
  const orders = new Set(its.map((i) => i.order_ref ?? i.id)).size;
  const waiting = p.kind === "card" && p.paid == null;
  const total = waiting ? its.reduce((a, i) => { const x = itemShare(i, data); return a + x.paid + x.nonGbp + x.purchase; }, 0)
    : p.kind === "wallet" ? (p.wallet_gbp ?? 0) : (p.paid ?? 0) + (p.non_gbp_fee ?? 0) + (p.purchase_fee ?? 0);
  return { items: its, orders, total, waiting };
}

export interface NewOrder { name: string; brand: string; category_id: string | null; site_yen: number; pieces: number; bought_on: string; link: string; whIncluded?: boolean }

/**
 * An item's share of its order's warehouse shipping bill: as confirmed, or (bill typed, bank lines not in yet) estimated
 * from its yen like any card payment. Nothing until a bill exists.
 */
export function shipShare(i: StockItem, data: StockData): { gbp: number; est: boolean } {
  if (i.wh_ship != null) return { gbp: i.wh_ship, est: false };
  const p = i.order_ref ? data.payments.find((x) => x.ship_order === i.order_ref) : undefined;
  if (!p || p.yen == null) return { gbp: 0, est: false };
  if (p.kind === "wallet") return { gbp: (p.wallet_gbp ?? 0) / Math.max(1, i.pieces), est: false };
  const P = p.yen / YEN_PER_GBP;
  return { gbp: (P * 1.0299 + 0.5) / Math.max(1, i.pieces), est: true };
}

/** Paid by (Eryk, 3 Dec): the card, or the Neokyo wallet at what its yen cost (£ per ¥). */
export type PaidBy = { kind: "card" } | { kind: "wallet"; rate: number };

/**
 * The warehouse shipping bill for an item's order (a bundle: all its pieces). By card it's confirmed later with the bank's
 * lines; from the wallet it's settled now, split evenly between the pieces.
 */
export async function addShipping(it: StockItem, yen: number, by: PaidBy = { kind: "card" }) {
  if (yen === 0) {
    // Nothing was billed after all: no payment, just no longer due.
    const none = supabase.from("stock_items").update({ wh_ship_due: false, wh_ship: 0 });
    const { error: e0 } = await (it.order_ref ? none.eq("order_ref", it.order_ref) : none.eq("id", it.id));
    if (e0) throw e0;
    return;
  }
  const wallet = by.kind === "wallet" ? round2(yen * by.rate) : null;
  const { error } = await supabase.from("stock_payments").insert({ batch_id: it.batch_id, kind: by.kind, paid_on: today(), yen, ship_order: it.order_ref ?? it.id, wallet_gbp: wallet });
  if (error) throw error;
  const sel = supabase.from("stock_items").select("id, free").order("code");
  const { data: its, error: e2 } = await (it.order_ref ? sel.eq("order_ref", it.order_ref) : sel.eq("id", it.id));
  if (e2) throw e2;
  const each = wallet != null ? pennies(wallet, its!.map((i) => (i.free ? 0 : 1))) : null;
  for (const [k, i] of its!.entries()) {
    const { error: e3 } = await supabase.from("stock_items").update(each ? { wh_ship_due: false, wh_ship: each[k] } : { wh_ship_due: false }).eq("id", i.id);
    if (e3) throw e3;
  }
}

/** A new item code's prefix in a batch: the source's code and the batch number (NK9-). */
const codePrefix = (b: StockBatch, src: StockSource) => `${src.code}${b.number}-`;

/**
 * Add stock → Imported: one order on a card payment. A bundle (pieces > 1) becomes one item per piece, each with its own code.
 * Pass the payment from the last "Add another" to keep orders on the same payment; returns it for the next one.
 */
export async function addOrder(o: NewOrder, paymentId: string | null, src: StockSource, by: PaidBy = { kind: "card" }): Promise<{ codes: string[]; paymentId: string; batch: StockBatch }> {
  const batch = await collectingBatch(src.name);
  let pay = paymentId;
  if (!pay) {
    const { data, error } = await supabase.from("stock_payments").insert({ batch_id: batch.id, kind: by.kind, paid_on: today(), ...(by.kind === "wallet" ? { yen: 0, wallet_gbp: 0 } : {}) }).select("id").single();
    if (error) throw error;
    pay = data.id as string;
  }
  // From the wallet: no bank lines. Each piece costs its share of the order's yen at the wallet's rate.
  const orderYen = o.site_yen + (src.name === "Neokyo" ? NEOKYO_ORDER_FEE : 0);
  const walletGbp = by.kind === "wallet" ? round2(orderYen * by.rate) : null;
  const walletEach = walletGbp != null ? pennies(walletGbp, Array(o.pieces).fill(1)) : null;
  const blank = (s?: string) => (s && s.trim() ? s.trim() : null);
  const order_ref = crypto.randomUUID(), codes: string[] = [];
  for (let k = 1; k <= o.pieces; k++) {
    const { data: code, error: codeErr } = await supabase.rpc("stock_next_code", { prefix: codePrefix(batch, src) });
    if (codeErr || !code) throw codeErr ?? new Error("Couldn't get the next code.");
    const { error } = await supabase.from("stock_items").insert({
      code, source: "imported", status: "paid", batch_id: batch.id, name: o.name.trim(), brand: blank(o.brand), category_id: o.category_id,
      bought_on: blank(o.bought_on), link: blank(o.link), payment_id: pay, site_yen: o.site_yen, order_ref, pieces: o.pieces, piece: k,
      wh_ship_due: o.whIncluded === false,
      ...(walletEach ? { paid: walletEach[k - 1], non_gbp_fee: 0, purchase_fee: 0 } : {}),
    });
    if (error) throw error;
    codes.push(code as string);
  }
  if (by.kind === "wallet") {
    const { data: p, error } = await supabase.from("stock_payments").select("yen, wallet_gbp").eq("id", pay).single();
    if (error) throw error;
    const { error: e2 } = await supabase.from("stock_payments").update({ yen: (p.yen ?? 0) + orderYen, wallet_gbp: round2((p.wallet_gbp ?? 0) + walletGbp!) }).eq("id", pay);
    if (e2) throw e2;
  }
  return { codes, paymentId: pay, batch };
}

/**
 * Add stock → Wholesale (Fleek): one bundle bought for one £ price is its own batch (Eryk, 30 Nov). No collecting,
 * nothing else joins it. No bank fee lines; the price is split evenly between its pieces.
 */
export async function addWholesale(o: Omit<NewOrder, "site_yen"> & { price: number }, src: StockSource): Promise<{ codes: string[]; batch: StockBatch }> {
  const batch = await newBatch(src.name, "pending");
  const blank = (s?: string) => (s && s.trim() ? s.trim() : null);
  const order_ref = crypto.randomUUID(), codes: string[] = [], each = pennies(o.price, Array(o.pieces).fill(1));
  for (let k = 1; k <= o.pieces; k++) {
    const { data: code, error: codeErr } = await supabase.rpc("stock_next_code", { prefix: codePrefix(batch, src) });
    if (codeErr || !code) throw codeErr ?? new Error("Couldn't get the next code.");
    const { error } = await supabase.from("stock_items").insert({
      code, source: "wholesale", status: "paid", batch_id: batch.id, name: o.name.trim(), brand: blank(o.brand), category_id: o.category_id,
      bought_on: blank(o.bought_on), link: blank(o.link), paid: each[k - 1], non_gbp_fee: 0, purchase_fee: 0, order_ref, pieces: o.pieces, piece: k,
    });
    if (error) throw error;
    codes.push(code as string);
  }
  return { codes, batch };
}

/** Split a £ total by weights in whole pennies (largest remainder), so the parts add up to the total exactly. */
export function pennies(total: number, weights: number[]): number[] {
  const ws = weights.some((w) => w > 0) ? weights : weights.map(() => 1);
  const p = Math.round(total * 100), W = ws.reduce((a, w) => a + w, 0);
  const raw = ws.map((w) => w * p / W);
  const out = raw.map(Math.floor);
  let left = p - out.reduce((a, x) => a + x, 0);
  raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out.map((x) => x / 100);
}

/**
 * Fleek's checkout fees (small order fee, buyer protection; Eryk, 4 Dec): one £ total for the bundles bought together, split
 * between them by price and evenly between each bundle's pieces, in whole pennies. Kept on each piece as its purchase fee.
 */
export async function applyCheckoutFees(batchIds: string[], fee: number) {
  const { data: its, error } = await supabase.from("stock_items").select("id, batch_id, paid").in("batch_id", batchIds).order("piece");
  if (error) throw error;
  const price = (b: string) => its!.filter((i) => i.batch_id === b).reduce((a, i) => a + (i.paid ?? 0), 0);
  const per = pennies(fee, batchIds.map(price));
  for (const [n, b] of batchIds.entries()) {
    const ps = its!.filter((i) => i.batch_id === b), each = pennies(per[n], ps.map(() => 1));
    for (const [k, i] of ps.entries()) { const { error: e } = await supabase.from("stock_items").update({ purchase_fee: each[k] }).eq("id", i.id); if (e) throw e; }
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Confirm a card payment with the bank's three lines. Each line is split in whole pennies that add up to it exactly: between its
 * orders by yen (a bundle evenly between its pieces), or a warehouse shipping bill evenly between its order's pieces.
 * The payment is marked confirmed last, so if anything fails it still says Confirm and can be saved again.
 */
export async function confirmPayment(p: StockPayment, data: StockData, lines: { paid: number; non_gbp_fee: number; purchase_fee: number }) {
  // Read fresh: the other person may have added an order to this payment since the page loaded.
  const sel = supabase.from("stock_items").select("id, code, batch_id, order_ref, site_yen, pieces, free").order("code");
  const { data: rows, error } = await (p.ship_order ? sel.or(`order_ref.eq.${p.ship_order},id.eq.${p.ship_order}`) : sel.eq("payment_id", p.id));
  if (error) throw error;
  const its = (rows ?? []).filter((i) => !i.free) as unknown as StockItem[];
  if (p.ship_order) {
    const each = pennies(lines.paid + lines.non_gbp_fee + lines.purchase_fee, its.map(() => 1));
    for (const [k, i] of its.entries()) { const { error: e } = await supabase.from("stock_items").update({ wh_ship: each[k] }).eq("id", i.id); if (e) throw e; }
  } else {
    const yen = its.map((i) => pieceYen(i, data));
    const paid = pennies(lines.paid, yen), fx = pennies(lines.non_gbp_fee, yen), buy = pennies(lines.purchase_fee, yen);
    for (const [k, i] of its.entries()) {
      const { error: e } = await supabase.from("stock_items").update({ paid: paid[k], non_gbp_fee: fx[k], purchase_fee: buy[k] }).eq("id", i.id);
      if (e) throw e;
    }
  }
  const { error: e2 } = await supabase.from("stock_payments").update(lines).eq("id", p.id);
  if (e2) throw e2;
}

/** Order refunded: all its pieces leave stock as Refunded. Neokyo puts its yen back into the wallet. */
export async function refundOrder(orderRef: string) {
  const { error } = await supabase.from("stock_items").update({ status: "refunded", exit_reason: "refunded", exit_date: today() })
    .eq("order_ref", orderRef).eq("status", "paid");
  if (error) throw error;
}

/** Top up the Neokyo wallet by card: the yen that went in and the bank's three lines. */
export async function topUpWallet(yen: number, lines: { paid: number; non_gbp_fee: number; purchase_fee: number }) {
  const { error } = await supabase.from("stock_payments").insert({ kind: "topup", yen, paid_on: today(), ...lines });
  if (error) throw error;
}

/**
 * The Neokyo wallet: what was in it before the app (setting), plus top-ups and refunds, minus bills paid from it.
 * Its £ value is what that yen cost; a refund brings back the order's purchase share (its fees are lost).
 */
export function walletState(data: StockData) {
  const start = data.settings.walletStart;
  let yen = start.yen, gbpv = start.gbp ?? start.yen / YEN_PER_GBP, est = start.gbp == null && start.yen > 0;
  for (const p of data.payments) {
    if (p.kind === "topup") { yen += p.yen ?? 0; gbpv += (p.paid ?? 0) + (p.non_gbp_fee ?? 0) + (p.purchase_fee ?? 0); }
    if (p.kind === "wallet") { const its = data.items.filter((i) => i.payment_id === p.id); yen -= p.yen ?? its.reduce((a, i) => a + pieceYen(i, data), 0); gbpv -= p.wallet_gbp ?? 0; }
  }
  for (const i of data.items.filter((x) => x.status === "refunded" && (itemSource(x, data)?.name ?? "Neokyo") === "Neokyo")) {
    // Alex, 4 Dec: nothing is lost. The order's whole cost, bank fees included, moves into the wallet and on to what it pays for next.
    const x = itemShare(i, data); yen += pieceYen(i, data); gbpv += x.paid + x.nonGbp + x.purchase; if (x.est) est = true;
  }
  // A lost batch's refund (Neokyo credits refunds to the wallet in yen; Eryk, 7 Dec)
  for (const b of data.batches.filter((x) => x.status === "lost" && sourceOf(x, data).kind === "imported")) { yen += b.lost_refund_yen ?? 0; gbpv += b.lost_refund_gbp ?? 0; }
  return { yen, gbp: gbpv, est };
}

/** The wallet's history (mockup v44): top-ups and refunds in, bills paid from it out. Newest first. */
export function walletLog(data: StockData): { date: string; what: string; yen: number }[] {
  const log: { date: string; what: string; yen: number }[] = [];
  for (const p of data.payments) {
    if (p.kind === "topup") log.push({ date: p.paid_on, what: "Top up", yen: p.yen ?? 0 });
    if (p.kind === "wallet") {
      const its = data.items.filter((i) => i.payment_id === p.id), b = data.batches.find((x) => x.id === p.batch_id);
      const orders = new Set(its.map((i) => i.order_ref ?? i.id)).size;
      log.push({ date: p.paid_on, what: p.ship_order ? `${data.items.find((i) => (i.order_ref ?? i.id) === p.ship_order)?.name ?? "Order"} · shipping`
        : `${b ? `Batch ${b.number} · ` : ""}${orders} order${orders === 1 ? "" : "s"}`, yen: -(p.yen ?? its.reduce((a, i) => a + pieceYen(i, data), 0)) });
    }
  }
  const refunds = new Map<string, { date: string; what: string; yen: number }>();
  for (const i of data.items.filter((x) => x.status === "refunded" && (itemSource(x, data)?.name ?? "Neokyo") === "Neokyo")) {
    const k = i.order_ref ?? i.id, r = refunds.get(k) ?? { date: i.exit_date ?? "", what: `Refund · ${i.name}`, yen: 0 };
    r.yen += pieceYen(i, data); refunds.set(k, r);
  }
  log.push(...refunds.values());
  for (const b of data.batches.filter((x) => x.status === "lost" && sourceOf(x, data).kind === "imported" && (x.lost_refund_yen ?? 0) > 0))
    log.push({ date: b.lost_refund_on ?? b.lost_on ?? "", what: `Lost refund · Batch ${b.number}`, yen: b.lost_refund_yen! });
  const st = data.settings.walletStart;
  if (st.yen > 0) log.push({ date: "", what: "Before the app", yen: st.yen });
  return log.sort((x, y) => (y.date || "").localeCompare(x.date || ""));
}

/**
 * A batch's return: what has come back so far. Sales (after platform fees and postage), paid kept-item
 * invoices and refunds received. Profit once it passes what the batch cost.
 */
export function batchReturn(b: StockBatch, data: StockData) {
  const its = data.items.filter((i) => i.batch_id === b.id);
  const ids = new Set(its.map((i) => i.id));
  const sales = data.sales.filter((x) => ids.has(x.item_id)).reduce((a, x) => a + x.sold_price - (x.fees ?? 0) - (x.shipping ?? 0), 0);
  const kept = its.filter((i) => i.status === "kept" && i.invoice_paid).reduce((a, i) => a + (i.item_cost ?? 0), 0);
  const refunds = its.filter((i) => i.status === "damaged").reduce((a, i) => a + (i.refund ?? 0), 0);
  const back = sales + kept + refunds + (b.status === "lost" ? b.lost_refund_gbp ?? 0 : 0) + (b.refund_gbp ?? 0), profit = back - batchTotals(b, data).total;
  return { back, profit };
}

// ---------- lost batches (Eryk, 7 Dec; mockup v57–58) ----------

/** A lost batch still waiting for its refund (or No refund). */
export const claimOpen = (b: StockBatch) => b.status === "lost" && b.lost_refund_yen == null;

/** Mark as lost: the batch is Lost from that day, and its items go to the bin as Lost. */
export async function markLost(b: StockBatch, on: string) {
  const { error } = await supabase.from("stock_batches").update({ status: "lost", lost_on: on, lost_refund_yen: null, lost_refund_gbp: null, lost_refund_on: null })
    .eq("id", b.id).in("status", ["pending", "shipped"]);
  if (error) throw error;
  const { error: e2 } = await supabase.from("stock_items").update({ status: "lost", exit_reason: "lost", exit_date: on })
    .eq("batch_id", b.id).in("status", ["paid", "in_transit"]);
  if (e2) throw e2;
}

/** Turned up: the batch and its lost items go back to In transit (Shipped), and any refund is undone. */
export async function turnedUp(b: StockBatch) {
  const { error } = await supabase.from("stock_batches").update({ status: "shipped", lost_on: null, lost_refund_yen: null, lost_refund_gbp: null, lost_refund_on: null })
    .eq("id", b.id).eq("status", "lost");
  if (error) throw error;
  const { error: e2 } = await supabase.from("stock_items").update({ status: "in_transit", exit_reason: null, exit_date: null })
    .eq("batch_id", b.id).eq("status", "lost");
  if (e2) throw e2;
}

/** Everything the batch cost in the site's currency: its orders (with Neokyo's ¥350), warehouse shipping bills and the batch shipping. */
export function batchYen(b: StockBatch, data: StockData) {
  const its = data.items.filter((i) => i.batch_id === b.id && i.status !== "refunded");
  const orders = new Set(its.map((i) => i.order_ref ?? i.id));
  const wh = data.payments.filter((p) => p.ship_order && orders.has(p.ship_order)).reduce((a, p) => a + (p.yen ?? 0), 0);
  return its.reduce((a, i) => a + pieceYen(i, data), 0) + wh + (b.shipping_yen ?? 0);
}

/**
 * A lost batch's refund. Imported: yen into the wallet, worth that share of what the batch cost (all its £ over all its ¥),
 * so a full refund is exactly no loss. Wholesale: £ back as typed. 0 = No refund. Closes the claim.
 */
export async function saveLostRefund(b: StockBatch, data: StockData, amount: number) {
  const imported = sourceOf(b, data).kind === "imported", total = batchTotals(b, data).total, y = batchYen(b, data);
  const gbpv = !imported ? round2(amount) : amount <= 0 ? 0 : round2(Math.min(total, y ? total * amount / y : amount / YEN_PER_GBP));
  const { error } = await supabase.from("stock_batches").update({ lost_refund_yen: imported ? Math.round(amount) : 0, lost_refund_gbp: gbpv, lost_refund_on: todayIso() })
    .eq("id", b.id).eq("status", "lost");
  if (error) throw error;
}

// ---------- Fleek refunds (Eryk, 7 Dec; mockup v59–60) ----------

/** Everything a Fleek bundle cost: its price, its checkout fees (kept as each piece's purchase fee) and its shipping. */
export function fleekFull(b: StockBatch, data: StockData) {
  const its = data.items.filter((i) => i.batch_id === b.id && i.status !== "refunded");
  return round2(its.reduce((a, i) => a + (i.paid ?? 0) + (i.non_gbp_fee ?? 0) + (i.purchase_fee ?? 0), 0)
    + (b.shipping_paid ?? 0) + (b.shipping_non_gbp_fee ?? 0) + (b.shipping_purchase_fee ?? 0));
}

/**
 * Fleek Order refunded: £ back to the card. Full (everything it cost): its items go to the bin as Refunded and the batch
 * closes as Refunded, so nothing is lost. Less (missing items, quality): the items stay and the refund comes off their
 * price (and landed cost, if set), split by price in whole pennies.
 */
export async function refundFleek(b: StockBatch, data: StockData, amount: number): Promise<"full" | "part"> {
  const full = fleekFull(b, data), day = todayIso();
  const its = data.items.filter((i) => i.batch_id === b.id && !EXITS.includes(i.status));
  if (amount >= full - 0.005) {
    const { error } = await supabase.from("stock_items").update({ status: "refunded", exit_reason: "refunded", exit_date: day }).in("id", its.map((i) => i.id));
    if (error) throw error;
    const { error: e2 } = await supabase.from("stock_batches").update({ status: "refunded", refund_gbp: round2(amount), refund_on: day }).eq("id", b.id);
    if (e2) throw e2;
    return "full";
  }
  const cut = pennies(amount, its.map((i) => i.paid ?? 0)), m = data.settings.floorMarkup;
  for (const [k, i] of its.entries()) {
    const cost = i.item_cost != null ? round2(i.item_cost - cut[k]) : null;
    const { error } = await supabase.from("stock_items").update({
      paid: round2((i.paid ?? 0) - cut[k]),
      ...(cost != null ? { item_cost: cost, floor_price: round2(cost * (1 + m)) } : {}),
    }).eq("id", i.id);
    if (error) throw error;
  }
  return "part";
}

/**
 * When a batch finished (Eryk, 8 Dec): every item has left stock (the last exit), a lost batch once its claim is closed,
 * or a refunded Fleek batch. null while anything is still in stock or a claim is open.
 */
export function batchFinished(b: StockBatch, data: StockData): string | null {
  if (b.status === "lost") return claimOpen(b) ? null : b.lost_refund_on ?? b.lost_on;
  if (b.status === "refunded") return b.refund_on;
  if (b.status !== "checked") return null;
  const its = data.items.filter((i) => i.batch_id === b.id);
  if (!its.length || !its.every((i) => EXITS.includes(i.status))) return null;
  return its.map((i) => i.exit_date ?? "").sort().pop() || null;
}

/** Archived on the 1st (Eryk, 8 Dec): finished in an earlier month. Still in the database, just not listed. */
export const thisMonth = (d: string | null | undefined) => !!d && d.slice(0, 7) === new Date().toLocaleDateString("en-CA").slice(0, 7);
export const batchArchived = (b: StockBatch, data: StockData) => { const f = batchFinished(b, data); return !!f && !thisMonth(f); };

/** The date a batch's current status started (for the Since column). */
export const batchSince = (b: StockBatch) =>
  (b.status === "lost" ? b.lost_on : b.status === "refunded" ? b.refund_on : ["collecting", "pending"].includes(b.status) ? b.started_on : b.status === "shipped" ? b.shipped_on : b.arrived_on) ?? b.started_on;

/** A tracking page that works for any carrier. */
export const trackingUrl = (tracking: string) => `https://t.17track.net/en#nums=${encodeURIComponent(tracking.trim())}`;

export interface ShipForm {
  shipped_on: string;
  carrier: string;
  shipping_paid: number | null;
  shipping_non_gbp_fee: number | null;
  shipping_purchase_fee: number | null;
  shipping_yen?: number | null;
  tracking: string;
}

/** Ship: the batch is shipped, its items go In transit, and (Imported) the source's next batch starts collecting. */
export async function shipBatch(b: StockBatch, f: ShipForm, reopen = true): Promise<number | null> {
  const blank = (s: string) => (s.trim() ? s.trim() : null);
  const { error } = await supabase.from("stock_batches").update({
    status: "shipped", shipped_on: f.shipped_on, carrier: blank(f.carrier), tracking: blank(f.tracking),
    shipping_paid: f.shipping_paid, shipping_non_gbp_fee: f.shipping_non_gbp_fee, shipping_purchase_fee: f.shipping_purchase_fee,
    shipping_yen: f.shipping_yen ?? null,
  }).eq("id", b.id).in("status", ["collecting", "pending"]);
  if (error) throw error;
  const { error: itemsErr } = await supabase.from("stock_items").update({ status: "in_transit" }).eq("batch_id", b.id).eq("status", "paid");
  if (itemsErr) throw itemsErr;
  if (!reopen) return null; // Wholesale: each bundle is its own batch, so nothing collects after it
  const next = await collectingBatch(b.proxy);
  return next.number;
}

// ---------- items ----------

export async function saveNotes(itemId: string, notes: string) {
  const { error } = await supabase.from("stock_items").update({ notes: notes.trim() ? notes : null }).eq("id", itemId);
  if (error) throw error;
}

export interface LogEntry { what: string; from_value: string | null; to_value: string | null; who: string; note: string | null; created_at: string }

export async function itemHistory(itemId: string): Promise<LogEntry[]> {
  const { data, error } = await supabase.from("stock_log").select("what, from_value, to_value, who, note, created_at")
    .eq("item_id", itemId).order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as LogEntry[];
}

const FIELD_LABEL: Record<string, string> = {
  status: "Status", notes: "Notes", name: "Name", brand: "Brand", category_id: "Category", paid: "Paid",
  non_gbp_fee: "Non-GBP fee", purchase_fee: "Purchase fee", item_cost: "Item cost", floor_price: "Floor price", bought_on: "Bought on", link: "Link",
  batch_id: "Batch", needs_steam: "Needs steam", needs_repair: "Needs repair", needs_measure: "Needs measuring",
  steam_done: "Steamed", repair_done: "Repaired", measure_done: "Measured", size: "Size", condition: "Condition",
  measurements: "Measurements", kept_by: "Kept by", location: "Location", refund: "Refund", customs: "Customs", other_costs: "Other costs",
};

/** One history line in plain words, e.g. "Paid → In transit". */
export function logLine(e: LogEntry): string {
  if (e.what === "created") return "Added";
  if (e.what === "sale.created") return "Sold";
  const label = FIELD_LABEL[e.what] ?? e.what.replace(/^sale\./, "Sale ").replace(/_/g, " ");
  if (e.what === "status") return `${STATUS_LABEL[e.from_value as ItemStatus] ?? e.from_value} → ${STATUS_LABEL[e.to_value as ItemStatus] ?? e.to_value}`;
  if (e.what === "notes" || e.what === "measurements") return `${label} changed`;
  if (e.to_value === "true" || e.to_value === "false") return `${label}: ${e.to_value === "true" ? "yes" : "no"}`;
  if (e.from_value == null) return `${label} set to ${e.to_value}`;
  if (e.to_value == null) return `${label} cleared`;
  return `${label}: ${e.from_value} → ${e.to_value}`;
}

// ---------- arrival and check ----------

export interface ArriveForm { arrived_on: string; customs: number | null; other_costs: number | null }

/** Arrived: the batch gets its arrival date and any customs / other costs; its items go To check. */
export async function arriveBatch(b: StockBatch, f: ArriveForm) {
  const { error } = await supabase.from("stock_batches").update({
    status: "arrived", arrived_on: f.arrived_on, customs: f.customs, other_costs: f.other_costs,
  }).eq("id", b.id).eq("status", "shipped");
  if (error) throw error;
  const { error: itemsErr } = await supabase.from("stock_items").update({ status: "to_check" }).eq("batch_id", b.id).eq("status", "in_transit");
  if (itemsErr) throw itemsErr;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Each item's final cost: what was paid + its two bank fees + its share of the batch's
 * shipping, shipping fees, customs and other costs, shared by what was paid (as the sheet does), in whole pennies
 * that add up to those costs exactly.
 * Items damaged at the warehouse and refunded orders never shipped, so they take no share.
 */
export function landedCosts(b: StockBatch, items: StockItem[], floorMarkup: number) {
  // Always in the same order, so checking a batch one item at a time gives the same split every time.
  const shipped = items.filter((i) => i.batch_id === b.id && i.damaged_where !== "warehouse" && i.status !== "refunded")
    .sort((x, y) => (x.id < y.id ? -1 : 1));
  const extras = (b.shipping_paid ?? 0) + (b.shipping_non_gbp_fee ?? 0) + (b.shipping_purchase_fee ?? 0) + (b.customs ?? 0) + (b.other_costs ?? 0);
  const priced = shipped.some((i) => (i.paid ?? 0) > 0);
  const share = pennies(extras, shipped.map((i) => (priced ? i.paid ?? 0 : i.free ? 0 : 1)));
  const out = new Map<string, { item_cost: number; floor_price: number }>();
  for (const [k, i] of shipped.entries()) {
    const cost = r2((i.paid ?? 0) + (i.non_gbp_fee ?? 0) + (i.purchase_fee ?? 0) + (i.wh_ship ?? 0) + share[k]);
    out.set(i.id, { item_cost: cost, floor_price: r2(cost * (1 + floorMarkup)) });
  }
  return out;
}

/**
 * What a batch still waits for before its arrival check, which sets the final costs: a card payment to confirm, or a
 * warehouse shipping bill to type. null once everything is in.
 */
export function costsWaiting(b: StockBatch, data: StockData): string | null {
  if (data.payments.some((p) => p.batch_id === b.id && p.kind === "card" && p.paid == null)) return "Confirm its payments first";
  if (data.items.some((i) => i.batch_id === b.id && i.wh_ship_due && i.status !== "refunded")) return "Add its warehouse shipping first";
  return null;
}

export type Needs = { steam: boolean; repair: boolean; measure: boolean };
export type CheckOutcome =
  | { out: "ready"; needs: Needs }
  | { out: "kept"; by: "Eryk" | "Alex" }
  | { out: "damaged"; refund: number | null };

/** Prep if anything needs doing, otherwise straight to Photos. */
export const afterReady = (n: Needs): ItemStatus => (n.steam || n.repair || n.measure ? "prep" : "photos");

/**
 * The arrival check for one or more items of a batch. Sets each item's final cost (and floor price),
 * then Ready → Prep (or Photos), Kept → out of stock with who kept it, Damaged → out of stock with any refund.
 * The batch turns Checked once none of its items are left to check.
 */
export async function checkItems(b: StockBatch, outcomes: Map<string, CheckOutcome>) {
  // Costs are final from here, so work them out from what's saved now, not from what this page loaded earlier.
  const data = await loadStock(), now = data.batches.find((x) => x.id === b.id);
  if (!now) throw new Error("Couldn't find the batch.");
  const waiting = costsWaiting(now, data);
  if (waiting) throw new Error(waiting);
  const costs = landedCosts(now, data.items, data.settings.floorMarkup);
  const day = new Date().toLocaleDateString("en-CA");
  for (const [id, o] of outcomes) {
    const c = costs.get(id);
    const base = { item_cost: c?.item_cost ?? null, date_added: day };
    const patch = o.out === "ready"
      ? { ...base, floor_price: c?.floor_price ?? null, status: afterReady(o.needs),
          needs_steam: o.needs.steam, needs_repair: o.needs.repair, needs_measure: o.needs.measure }
      : o.out === "kept"
        ? { ...base, status: "kept", kept_by: o.by, exit_date: day, exit_reason: "kept", invoice_paid: false }
        : { ...base, status: "damaged", damaged_where: "arrival", exit_date: day, exit_reason: "damaged", refund: o.refund };
    const { error } = await supabase.from("stock_items").update(patch).eq("id", id).eq("status", "to_check");
    if (error) throw error;
  }
  const { count, error } = await supabase.from("stock_items").select("id", { count: "exact", head: true }).eq("batch_id", b.id).eq("status", "to_check");
  if (error) throw error;
  if (!count) {
    const { error: bErr } = await supabase.from("stock_batches").update({ status: "checked" }).eq("id", b.id).eq("status", "arrived");
    if (bErr) throw bErr;
  }
}

// ---------- prep and measuring ----------

export type Job = "steam" | "repair" | "measure";

/** Tick a job done (or not). Once every job it needs is done, it moves on to Photos. */
export async function setJobDone(it: StockItem, job: Job, done: boolean): Promise<boolean> {
  const next = { steam: it.steam_done, repair: it.repair_done, measure: it.measure_done, [job]: done };
  const finished = (!it.needs_steam || next.steam) && (!it.needs_repair || next.repair) && (!it.needs_measure || next.measure)
    && (it.needs_steam || it.needs_repair || it.needs_measure || done);
  const { error } = await supabase.from("stock_items").update({
    [`${job}_done`]: done, ...(finished && it.status === "prep" ? { status: "photos" } : {}),
  }).eq("id", it.id);
  if (error) throw error;
  return finished && it.status === "prep";
}

/**
 * Prep: add or remove Steam or Alter on an item (Eryk, 14 Dec). Measure always stays. Removing the last job
 * still to do finishes Prep (→ Photos). Returns true if it moved on.
 */
export async function setNeed(it: StockItem, job: "steam" | "repair", on: boolean): Promise<boolean> {
  const need = { steam: it.needs_steam, repair: it.needs_repair, measure: it.needs_measure, [job]: on };
  const done = { steam: it.steam_done, repair: it.repair_done, measure: it.measure_done, [job]: on ? false : it[`${job}_done`] };
  const finished = !on && it.status === "prep" && (["steam", "repair", "measure"] as const).every((j) => !need[j] || done[j]);
  const { error } = await supabase.from("stock_items").update({ [`needs_${job}`]: on, ...(on ? { [`${job}_done`]: false } : {}), ...(finished ? { status: "photos" } : {}) }).eq("id", it.id);
  if (error) throw error;
  return finished;
}

// ---------- free extras and order numbers (Eryk, 14 Dec; mockup v88–92) ----------

const COST_COLS = ["paid", "non_gbp_fee", "purchase_fee", "wh_ship"] as const;

/** Re-split an order's costs over its paid pieces (free ones get £0), renumber the pieces, and refresh landed costs. */
async function resplitOrder(order: StockItem[], data: StockData) {
  const paid = order.filter((i) => !i.free).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const tot = Object.fromEntries(COST_COLS.map((c) => [c, order.reduce((a, i) => a + (i[c] ?? 0), 0)])) as Record<(typeof COST_COLS)[number], number>;
  const siteYen = order.find((i) => i.site_yen != null)?.site_yen ?? null;
  const shares = Object.fromEntries(COST_COLS.map((c) => [c, pennies(tot[c], paid.map(() => 1))])) as Record<(typeof COST_COLS)[number], number[]>;
  const rows = new Map<string, Record<string, unknown>>();
  for (const i of order.filter((x) => x.free)) rows.set(i.id, { paid: 0, non_gbp_fee: 0, purchase_fee: 0, wh_ship: i.wh_ship == null ? null : 0, pieces: 1, piece: 1, site_yen: siteYen == null ? null : 0 });
  paid.forEach((i, k) => rows.set(i.id, { ...Object.fromEntries(COST_COLS.map((c) => [c, c === "wh_ship" && tot.wh_ship === 0 && i.wh_ship == null ? null : shares[c][k]])), pieces: paid.length, piece: k + 1, site_yen: siteYen }));
  for (const [id, row] of rows) { const { error } = await supabase.from("stock_items").update(row).eq("id", id); if (error) throw error; }
  // Already through the arrival check: their final cost and floor price follow the new split.
  const b = data.batches.find((x) => x.id === order[0].batch_id);
  if (b) {
    const after = data.items.map((i) => (rows.has(i.id) ? { ...i, ...(rows.get(i.id) as Partial<StockItem>) } : i));
    const costs = landedCosts(b, after, data.settings.floorMarkup);
    for (const i of after.filter((x) => x.batch_id === b.id && x.item_cost != null)) {
      const c = i.free ? { item_cost: 0, floor_price: 0 } : costs.get(i.id);
      if (c) { const { error } = await supabase.from("stock_items").update(c).eq("id", i.id); if (error) throw error; }
    }
  }
}

/** The next free code in a batch: FL3-E1, FL3-E2... */
const freeCode = (b: StockBatch, data: StockData, prefix: string) => {
  const n = data.items.filter((i) => i.batch_id === b.id).map((i) => /-E(\d+)$/.exec(i.code)?.[1]).filter(Boolean).map(Number);
  return `${prefix}E${(n.length ? Math.max(...n) : 0) + 1}`;
};

/** ⋯ → Mark as free / Mark as paid: one click either way. The order's total never changes; it's re-split over its paid pieces. */
export async function setFree(it: StockItem, data: StockData, free: boolean): Promise<string> {
  const b = data.batches.find((x) => x.id === it.batch_id);
  if (!b) throw new Error("This item isn't in a batch.");
  const prefix = it.code.replace(/E?\d+$/, "");
  let code = it.code;
  if (free) code = freeCode(b, data, prefix);
  else if (it.was_code && !data.items.some((i) => i.code === it.was_code)) code = it.was_code;
  else { const { data: c, error } = await supabase.rpc("stock_next_code", { prefix }); if (error || !c) throw new Error(error?.message || "Couldn't get a code."); code = String(c); }
  const { error } = await supabase.from("stock_items").update({ free, code, was_code: free ? it.code : null }).eq("id", it.id);
  if (error) throw error;
  const me = { ...it, free, code };
  const order = it.order_ref ? data.items.filter((i) => i.order_ref === it.order_ref).map((i) => (i.id === it.id ? me : i)) : [me];
  await resplitOrder(order, data);
  return code;
}

/** Batch ⋯ → Add free item: a new £0 item in the batch, found at the check. */
export async function addBatchItem(b: StockBatch, data: StockData, name: string, free: boolean): Promise<string> {
  const its = data.items.filter((i) => i.batch_id === b.id), first = its.find((i) => !i.free) ?? its[0];
  if (!first) throw new Error("The batch has no items to copy from.");
  const prefix = first.code.replace(/E?\d+$/, ""), checked = b.status === "checked";
  let code: string;
  if (free) code = freeCode(b, data, prefix);
  else { const { data: c, error } = await supabase.rpc("stock_next_code", { prefix }); if (error || !c) throw new Error(error?.message || "Couldn't get a code."); code = String(c); }
  // Paid (Eryk, 14 Dec): it joins the bundle, so no price to type; the order's total is re-split over one more piece below.
  const row = {
    code, source: first.source, batch_id: b.id, name: name.trim() || first.name, category_id: first.category_id, bought_on: first.bought_on,
    free, paid: 0, non_gbp_fee: 0, purchase_fee: 0, pieces: 1, piece: 1,
    order_ref: free || !first.order_ref ? crypto.randomUUID() : first.order_ref, payment_id: free ? null : first.payment_id, site_yen: free ? null : first.site_yen,
    ...(checked ? { status: "prep", needs_measure: true, item_cost: 0, floor_price: 0, date_added: today() } : { status: "to_check" }),
  };
  const { data: made, error } = await supabase.from("stock_items").insert(row).select("id").single();
  if (error) throw error;
  if (!free && first.order_ref) {
    const me = { ...first, ...row, id: made.id, wh_ship: first.wh_ship == null ? null : 0 } as StockItem;
    await resplitOrder([...data.items.filter((i) => i.order_ref === first.order_ref), me], { ...data, items: [...data.items, me] });
  }
  return code;
}

/** A batch's order number (empty clears it). */
export async function saveOrderNo(batchId: string, v: string) {
  const { error } = await supabase.from("stock_batches").update({ order_no: v.trim() || null }).eq("id", batchId);
  if (error) throw error;
}

/** Save measuring-form fields (size, condition, measurements, category, notes). */
/** Save item fields: the measuring form, and the Details pencils (name, brand, bought on, paid and its fees...). */
export async function updateItem(id: string, patch: Partial<Pick<StockItem, "size" | "condition" | "measurements" | "category_id" | "notes" | "name" | "brand" | "bought_on" | "paid" | "non_gbp_fee" | "purchase_fee" | "location" | "item_cost" | "listed_price" | "est_sale">>) {
  const { error } = await supabase.from("stock_items").update(patch).eq("id", id);
  if (error) throw error;
}

// ---------- invoices ----------

/** Emails a kept item's invoice (a PDF) to whoever kept it. Returns who it went to. */
export async function sendInvoice(itemId: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch("/api/stock/invoice", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify({ itemId }),
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.error || `Invoice not sent (${res.status})`);
  return out.to as string;
}

/** After Sort: these items' photos are in their folders, so they move on to Generate. */
export async function photosDone(itemIds: string[]) {
  if (!itemIds.length) return;
  const { error } = await supabase.from("stock_items").update({ status: "generate" }).in("id", itemIds).eq("status", "photos");
  if (error) throw error;
}

/** Every photo was taken back out of the item in the photo inbox: it goes back to Photos. */
export async function photosUndone(itemId: string) {
  const { error } = await supabase.from("stock_items").update({ status: "photos" }).eq("id", itemId).eq("status", "generate");
  if (error) throw error;
}

// ---------- generate (Eryk, 30 Nov; mockup v24–29) ----------

/** Where an item is in Generate: Ready, Generating… or Failed (the platforms the AI didn't manage). */
export function genState(it: StockItem, data: StockData): { state: "ready" | "generating" | "failed"; failed: string[] } {
  // Generating for more than 10 minutes means it stopped without saying: treat it as not running.
  if (it.generating_at && Date.now() - new Date(it.generating_at).getTime() < 10 * 60_000) return { state: "generating", failed: [] };
  const failed = data.listings.filter((l) => l.item_id === it.id && l.failed).map((l) => l.platform);
  return { state: failed.length ? "failed" : "ready", failed };
}

/** The photos that go to the AI: the ticked ones, else the first three (by name). */
export const aiPhotoNames = (it: StockItem, all: string[]) => {
  // Ticked names that no longer match a photo (renamed or moved) count as nothing ticked.
  const on = it.ai_photos?.length ? all.filter((n) => it.ai_photos!.includes(n)) : [];
  return on.length ? on : all.slice(0, 3);
};

/** Tick or untick a photo for the AI. */
export async function setAiPhotos(itemId: string, names: string[]) {
  const { error } = await supabase.from("stock_items").update({ ai_photos: names }).eq("id", itemId);
  if (error) throw error;
}

/**
 * Generate one item: reads its AI photos from OS Photos/<code> and sends them to the server, which writes each
 * platform's listing (and the SKU). `only` = Regenerate just these platforms. Returns the failed platforms.
 */
export async function generateItem(it: StockItem, dir: FileSystemDirectoryHandle, only?: string[]): Promise<{ failed: string[]; done: boolean; errors: Record<string, string> }> {
  const folder = await itemFolder(dir, it);
  if (!folder) throw new Error(`No photos for ${it.code}: sort them in the photo inbox first.`);
  const files: File[] = [];
  for await (const [name, h] of (folder as any).entries()) if (h.kind === "file" && /\.(jpe?g|png|webp)$/i.test(name)) files.push(await (h as FileSystemFileHandle).getFile());
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const pick = new Set(aiPhotoNames(it, files.map((f) => f.name)));
  const form = new FormData();
  form.append("itemId", it.id);
  // The AI gets smaller copies (1280 px, 70%), so a few photos stay under the 4.5 MB limit; the originals are untouched.
  const small = await Promise.all(files.filter((f) => pick.has(f.name)).map((f) => compressImage(f)));
  small.forEach((f) => form.append("photos", f, f.name));
  (only ?? []).forEach((p) => form.append("only", p));
  const { data } = await supabase.auth.getSession();
  const res = await fetch("/api/stock/generate", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: form });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) {
    // Say why in plain words (Eryk, 13 Dec).
    if (out?.error) throw new Error(`${it.code}: ${out.error}`);
    throw new Error(`${it.code}: ${res.status === 413 ? "the photos ticked for the AI are too big to send together (over 4.5 MB). Tick fewer, or smaller ones."
      : res.status === 504 ? "the AI took too long (over 5 minutes). Try again, or tick fewer photos."
      : res.status === 401 || res.status === 403 ? "you're signed out. Sign in again, then generate."
      : `the server failed (status ${res.status}).`}`);
  }
  // The item now has its SKU: its folder in OS Photos is renamed to match (Eryk, 15 Dec).
  if (out.sku) await folderToSku(dir, it.code, out.sku).catch((e) => console.warn(`Couldn't rename ${it.code}'s folder to ${out.sku}`, e));
  return { failed: out.failed ?? [], done: !!out.done, errors: (out.errors ?? {}) as Record<string, string> };
}

// ---------- upload (mockup: Upload → Uploaded) ----------

/**
 * Uploaded: it went up on these platforms at this price. It goes Live and its clock starts (new, no stage yet;
 * Stage 1 is due after the stage timings). The listed price never changes; the current price is what drops later.
 */
export type UploadSite = { st: "draft" | "up"; link?: string | null };
export const hasDraft = (it: StockItem) => it.status === "upload" && Object.values(it.upload_sites ?? {}).some((x) => x.st === "draft");

/** The sites as saved right now. The page's copy can be a moment behind, and saving over that lost the other site's draft. */
export async function uploadSitesNow(itemId: string): Promise<Record<string, UploadSite>> {
  const { data, error } = await supabase.from("stock_items").select("status, upload_sites").eq("id", itemId).single();
  if (error) throw error;
  if (data.status !== "upload") throw new Error("It’s no longer in Upload. Refresh the page.");
  return { ...(data.upload_sites ?? {}) };
}

/** Upload: save one site's state from its pill pop-up (null clears it). */
export async function saveUploadSite(it: StockItem, platformId: string, site: UploadSite | null) {
  const next = await uploadSitesNow(it.id);
  if (site) next[platformId] = site; else delete next[platformId];
  const { error } = await supabase.from("stock_items").update({ upload_sites: next }).eq("id", it.id);
  if (error) throw error;
}

export async function markUploaded(it: StockItem, platformIds: string[], listed: number, estSale: number | null, links: Record<string, string> = {}) {
  const day = today();
  const { error: pErr } = await supabase.from("stock_item_platforms").insert(platformIds.map((platform_id) => ({ item_id: it.id, platform_id, up_on: day, link: links[platform_id]?.trim() || null })));
  if (pErr) throw pErr;
  const { error } = await supabase.from("stock_items").update({
    status: "live", listed_price: listed, current_price: listed, est_sale: estSale, stage: null, stage_date: day, upload_sites: {},
  }).eq("id", it.id).eq("status", "upload");
  if (error) throw error;
}

// ---------- live: the stage ladder (mockup Live; rules from lib/listing-ladder.ts) ----------

export type Stage = "1" | "2" | "3" | "floor";
export const STAGE_NAME: Record<Stage, string> = { "1": "Stage 1", "2": "Stage 2", "3": "Stage 3", floor: "Floor" };
/** 0 = new, 1–3 = stages, 4 = Floor (how much of the bar is filled). */
export const stageReached = (st: Stage | null) => (st ? { "1": 1, "2": 2, "3": 3, floor: 4 }[st] : 0);
const NEXT_STAGE: Record<string, string> = { "": "Stage 1", "1": "Stage 2", "2": "Stage 3", "3": "Check-in", floor: "Floor check" };
const todayIso = () => new Date().toLocaleDateString("en-CA");
const dayNo = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);

/**
 * Where a Live item is on the ladder: its next step and in how many days (≤ 0 = due), days on this stage, days
 * paused, and the two price suggestions when Stage 2 or 3 is due (had interest / no interest), never below its floor.
 */
export function liveInfo(it: StockItem, data: StockData) {
  const tm = data.settings.timings, full = timings(data.settings.startDays).first, d = (k: number) => Math.round(full * k);
  const st = it.stage ?? "";
  const wait = d(st === "" ? tm.stage1 : st === "3" || it.on_hold ? tm.checkin : st === "floor" ? tm.floor_check : st === "1" ? tm.stage2 : tm.stage3);
  const today = dayNo(todayIso());
  const paused = it.paused_on ? today - dayNo(it.paused_on) : 0;
  const onStage = today - dayNo(it.stage_date ?? it.created_at) - paused;
  const dueIn = wait - onStage;
  const next = it.on_hold ? "Check-in" : NEXT_STAGE[st];
  const floor = it.floor_price ?? it.est_sale;
  let sugg: { interest: number; none: number } | null = null;
  if (dueIn <= 0 && !it.on_hold && (st === "1" || st === "2") && it.listed_price != null && floor != null) {
    const gap = Math.max(0, it.listed_price - floor), at = (k: number) => Math.max(Math.ceil(floor), Math.floor(it.listed_price! - gap * k));
    const ps = data.settings.suggestions;
    sugg = st === "1" ? { interest: at(ps.s2_interest), none: at(ps.s2_none) } : { interest: at(ps.s3_interest), none: at(ps.s3_none) };
  }
  return { next, dueIn, onStage, paused, sugg };
}

/** A ladder step (1, 2, 3, Floor) and what changed with it: the new price, a new title, a new cover. */
export async function setStage(it: StockItem, stage: Stage, price: number | null, title: boolean, cover: boolean) {
  const { error: e1 } = await supabase.from("stock_stage_changes").insert({
    item_id: it.id, stage, price_before: it.current_price, price_after: price ?? it.current_price, new_title: title, new_cover: cover,
  });
  if (e1) throw e1;
  const { error } = await supabase.from("stock_items").update({
    stage, stage_date: todayIso(), on_hold: false, ...(price != null ? { current_price: price } : {}),
  }).eq("id", it.id);
  if (error) throw error;
}

/** Hold: stays where it is; its next step becomes a check-in. */
export async function setHold(it: StockItem, on: boolean) {
  const { error } = await supabase.from("stock_items").update({ on_hold: on, ...(on ? { stage_date: todayIso() } : {}) }).eq("id", it.id);
  if (error) throw error;
}

/** Take it down from one platform. Down everywhere → Taken down, and its clock stops. */
export async function takeDown(it: StockItem, platformId: string, data: StockData) {
  const row = data.up.find((u) => u.item_id === it.id && u.platform_id === platformId);
  if (!row) return;
  const { error } = await supabase.from("stock_item_platforms").update({ down_on: todayIso(), down_reason: "taken_down" }).eq("id", row.id);
  if (error) throw error;
  if (!data.up.some((u) => u.item_id === it.id && u.id !== row.id)) {
    const { error: e2 } = await supabase.from("stock_items").update({ status: "taken_down", paused_on: todayIso() }).eq("id", it.id);
    if (e2) throw e2;
  }
}

// ---------- listing links (Eryk, 15 Dec: there was no way to add them; mockup: Upload step + platform pop-up) ----------

/** A pasted listing link, or a blank (null). Anything that isn't a web link is refused. */
export function cleanLink(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (!/^https?:\/\/\S+$/i.test(t)) throw new Error("That isn’t a link.");
  return t;
}

/** Saves (or clears) the link of one live listing row. */
export async function setListingLink(rowId: string, link: string | null) {
  const { error } = await supabase.from("stock_item_platforms").update({ link }).eq("id", rowId);
  if (error) throw error;
}

/** Has it ever been up on this site? No = the pill's pop-up offers Uploaded (with price and link), not Reuploaded. */
export async function everOn(itemId: string, platformId: string) {
  const { count, error } = await supabase.from("stock_item_platforms").select("id", { count: "exact", head: true }).eq("item_id", itemId).eq("platform_id", platformId);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** Up on a new site (Eryk, 22 Dec; mockup v109): at the item's current price unless changed, with its link. One price per item. */
export async function uploadToSite(it: StockItem, platformId: string, price: number, link: string | null) {
  await reupload(it, platformId, link);
  if (price !== it.current_price) {
    const { error } = await supabase.from("stock_items").update({ current_price: price }).eq("id", it.id);
    if (error) throw error;
  }
}

/** Back up on a platform. If it was down everywhere it's Live again, and the clock carries on where it stopped.
 *  The listing keeps the link it had last time on that platform. */
export async function reupload(it: StockItem, platformId: string, link?: string | null) {
  const { data: last } = await supabase.from("stock_item_platforms").select("link").eq("item_id", it.id).eq("platform_id", platformId)
    .not("link", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("stock_item_platforms").insert({ item_id: it.id, platform_id: platformId, up_on: todayIso(), link: link !== undefined ? link : last?.link ?? null });
  if (error) throw error;
  if (it.status === "taken_down") {
    const pausedDays = it.paused_on ? dayNo(todayIso()) - dayNo(it.paused_on) : 0;
    const from = it.stage_date ? new Date(Date.parse(`${it.stage_date}T12:00:00Z`) + pausedDays * 86_400_000).toISOString().slice(0, 10) : todayIso();
    const { error: e2 } = await supabase.from("stock_items").update({ status: "live", paused_on: null, stage_date: from }).eq("id", it.id);
    if (e2) throw e2;
  }
}

// ---------- Sold (mockup: Record a sale, bundles option A, Returned; Eryk, 4 Dec) ----------

/** How it sold, from the price: at or above listed, at or above the current price, or below it (an offer or a counter). */
export function howSold(it: StockItem, price: number): { label: "Full price" | "After price drops" | "Offer"; pct: number | null } {
  const listed = it.listed_price ?? it.current_price, cur = it.current_price ?? listed;
  const pct = listed ? Math.round((price / listed) * 100) : null;
  return { label: listed != null && price >= listed ? "Full price" : cur != null && price >= cur ? "After price drops" : "Offer", pct };
}

/** The items' platform rows: sold here, or ticked as taken down elsewhere. The rest stay up as "to take down". */
async function closeUp(itemId: string, soldOn: string | null, also: string[], data: StockData) {
  for (const u of data.up.filter((x) => x.item_id === itemId && (x.platform_id === soldOn || also.includes(x.platform_id)))) {
    const { error } = await supabase.from("stock_item_platforms").update({ down_on: todayIso(), down_reason: u.platform_id === soldOn ? "sold_here" : "sold_elsewhere" }).eq("id", u.id);
    if (error) throw error;
  }
}

async function markSold(it: StockItem) {
  const { error } = await supabase.from("stock_items").update({ status: "sold", exit_date: todayIso(), exit_reason: "sold" }).eq("id", it.id);
  if (error) throw error;
}

/** Record a sale of one item: the price, platform, fees and postage; ticked platforms are taken down too. */
export async function recordSale(it: StockItem, s: { price: number; platformId: string; fees: number | null; shipping: number | null; how: string; down: string[] }, data: StockData) {
  const { error } = await supabase.from("stock_sales").insert({ item_id: it.id, sold_price: s.price, platform_id: s.platformId, fees: s.fees, shipping: s.shipping, how_sold: s.how, stage_at_sale: it.stage });
  if (error) throw error;
  await markSold(it);
  await closeUp(it.id, s.platformId, s.down, data);
}

/**
 * Record a bundle: what it sold for, split by each item's share of their current prices (Eryk: "a ratio of all items
 * to the total"). Fees and postage are split the same way.
 */
export async function recordBundle(its: StockItem[], b: { total: number; platformId: string; fees: number | null; shipping: number | null; offer: "Offer" | "Counter" }, data: StockData) {
  const { count, error: ce } = await supabase.from("stock_bundles").select("id", { count: "exact", head: true });
  if (ce) throw ce;
  const code = `B-${String((count ?? 0) + 1).padStart(2, "0")}`;
  const { data: row, error } = await supabase.from("stock_bundles").insert({ code, total: b.total, platform_id: b.platformId, fees: b.fees, shipping: b.shipping, offer: b.offer.toLowerCase() }).select("id").single();
  if (error) throw error;
  const sum = its.reduce((a, i) => a + (i.current_price ?? 0), 0);
  const ws = its.map((i) => (sum ? i.current_price ?? 0 : 1));
  const sold = pennies(b.total, ws), fees = b.fees == null ? null : pennies(b.fees, ws), ship = b.shipping == null ? null : pennies(b.shipping, ws);
  for (const [k, i] of its.entries()) {
    const { error: e2 } = await supabase.from("stock_sales").insert({
      item_id: i.id, sold_price: sold[k], platform_id: b.platformId, fees: fees ? fees[k] : null,
      shipping: ship ? ship[k] : null, how_sold: b.offer, stage_at_sale: i.stage, bundle_id: row.id,
    });
    if (e2) throw e2;
    await markSold(i);
    await closeUp(i.id, b.platformId, [], data);
  }
  return code;
}

/** A platform it's still up on after the sale: ticked off once taken down there. */
export async function soldTakenDown(it: StockItem, platformId: string, data: StockData) { await closeUp(it.id, null, [platformId], data); }

/** A sale's fees or shipping, added or corrected after the sale (Eryk, 27 Dec; mockup v110). */
export async function saveSaleCost(saleId: string, field: "fees" | "shipping", value: number | null) {
  const { error } = await supabase.from("stock_sales").update({ [field]: value }).eq("id", saleId);
  if (error) throw error;
}

/** Returned: the sale is undone (kept, marked returned) and the item goes back to Upload to be relisted. */
export async function returnSale(it: StockItem, data: StockData) {
  const sale = data.sales.find((x) => x.item_id === it.id);
  if (sale) { const { error } = await supabase.from("stock_sales").update({ returned_on: todayIso() }).eq("id", sale.id); if (error) throw error; }
  for (const u of data.up.filter((x) => x.item_id === it.id)) {
    const { error } = await supabase.from("stock_item_platforms").update({ down_on: todayIso(), down_reason: "taken_down" }).eq("id", u.id);
    if (error) throw error;
  }
  const { error } = await supabase.from("stock_items").update({ status: "upload", exit_date: null, exit_reason: null }).eq("id", it.id);
  if (error) throw error;
}
