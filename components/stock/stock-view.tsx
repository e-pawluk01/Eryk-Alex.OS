"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, Search, Check, Wind, Scissors, Ruler, Folder, Wallet, Wrench, X, Trash2 } from "lucide-react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { supabase } from "@/lib/supabase";
import {
  loadStock, StockData, StockItem, StockBatch, sourceOf, genState, generateItem, liveInfo, stageReached, STAGE_NAME, GROUPS, GroupKey, STATUS_LABEL, inStock, gbp, itemShare, REMOVED, whyOf, lossOf, hasDraft, exitLabel, thisMonth,
} from "@/lib/stock";
import { WalletDialog } from "./wallet";
import { HowPill } from "./sold";
import { SettingsDialog } from "./settings";
import { ListingDialog } from "./generate";
import { AddStockDialog } from "./add-stock-dialog";
import { BatchList, BatchPanel, ShipDialog, ArriveDialog, CheckDialog, LostRefundDialog, batchAction } from "./batches";
import { ItemPanel } from "./item-panel";
import { PhotoFolderDialog, PhotoInbox } from "./photos";
import { photoFolder, FolderState } from "@/lib/photos";
import { StatusChip, BatchTag, PiecePill, cx } from "./ui";
import s from "./stock.module.css";


/** The list's info column (mockup infoFor): the batch for orders, the jobs for Prep, "Measured · category" for Photos. */
function infoFor(it: StockItem, batch: StockBatch | undefined, data: StockData, category: string | undefined) {
  if (it.status === "sold") { const x = data.sales.find((y) => y.item_id === it.id); return x ? <HowPill how={x.how_sold} bundle={x.bundle_code} short /> : null; }
  if (it.status === "prep") {
    // Only the jobs it needs (ticked at the check).
    const jobs = ([["Steam", Wind, it.steam_done, it.needs_steam], ["Alter", Scissors, it.repair_done, it.needs_repair], ["Measure", Ruler, it.measure_done, it.needs_measure]] as const).filter((j) => j[3]);
    return (
      <span className={s.jobi}>
        {jobs.map(([k, Icon, done]) => (
          <span key={k} className={done ? s.on : undefined} title={`${k}${done ? " done" : ""}`} aria-label={`${k}${done ? " done" : " to do"}`}><Icon className="w-[15px] h-[15px]" /></span>
        ))}
      </span>
    );
  }
  if (it.status === "photos") return `Measured · ${category ?? "—"}`;
  // Generate (Eryk, 30 Nov): Ready (blue) → Generating… → Failed (red)
  if (it.status === "generate") {
    const g = genState(it, data);
    return g.state === "generating" ? <span className={s.chip} style={{ "--c": "#8a8f98" } as React.CSSProperties}>Generating…</span>
      : g.state === "failed" ? <span className={cx(s.chip, s.bad)} title={`${g.failed.join(", ")} didn't generate`}>Failed</span>
      : <span className={s.chip} style={{ "--c": "#5fb7e8" } as React.CSSProperties}>Ready</span>;
  }
  // Live / Taken down: the stage bar (grey while on hold or down everywhere).
  if (it.status === "live" || it.status === "taken_down") return <StageBar item={it} />;
  // Upload (Eryk, 30 Nov): waiting to be uploaded is Ready, the same pill as Generate.
  // Draft once any site has a draft (Eryk, 20 Dec)
  if (it.status === "upload") return hasDraft(it) ? <span className={s.chip} style={{ "--c": "#8a8f98" } as React.CSSProperties}>Draft</span> : <span className={s.chip} style={{ "--c": "#5fb7e8" } as React.CSSProperties}>Ready</span>;
  return null;
}

/** The list's stage bar (mockup stageBar): filled to the stage reached, notched into 1 / 2 / 3 / Floor. */
function StageBar({ item }: { item: StockItem }) {
  const held = item.on_hold || item.status === "taken_down";
  const label = (item.stage ? STAGE_NAME[item.stage] : "New") + (item.on_hold ? " · on hold" : item.status === "taken_down" ? " · taken down" : "");
  return (
    <span className={cx(s.sbar, s.grad, held && s.held)} title={label} aria-label={label}>
      <span className={s.rest} style={{ width: `${100 - stageReached(item.stage) * 25}%` }} />
      {[25, 50, 75].map((p) => <span key={p} className={s.cut} style={{ left: `calc(${p}% - 1px)` }} />)}
    </span>
  );
}

/** The colour of the stage a due item moves to (its row glows in it). */
const NEXT_COLOUR: Record<string, string> = { "": "#3987e5", "1": "#9085e9", "2": "#d55181", "3": "#e66767", floor: "#e66767" };

/** The price shown in the list: an order's rough price (its share of the payment + bank fees; estimated until confirmed), or what it cost. */
function priceOf(it: StockItem, data: StockData): string | null {
  if (["paid", "in_transit", "to_check"].includes(it.status)) {
    if (it.item_cost != null) return gbp(it.item_cost);
    const x = itemShare(it, data);
    if (!x.est && it.paid == null && it.non_gbp_fee == null && it.purchase_fee == null) return null;
    return (it.source === "wholesale" ? "" : "~") + gbp(x.paid + x.nonGbp + x.purchase); // Fleek's prices are final (Eryk, 4 Dec)
  }
  if (["live", "taken_down"].includes(it.status) && it.current_price != null) return gbp(it.current_price);
  if (it.status === "sold") { const x = data.sales.find((y) => y.item_id === it.id); return x ? gbp(x.sold_price) : null; }
  return null;
}

export function StockView() {
  const [data, setData] = useState<StockData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<GroupKey>("Live");
  // The bin (mockup): Removed items, last 21 days
  const [bin, setBin] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Open panels / pop-ups, by id so they always show the latest data.
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [openBatch, setOpenBatch] = useState<string | null>(null);
  const [shipping, setShipping] = useState<string | null>(null);
  const [arriving, setArriving] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [wallet, setWallet] = useState(false);
  const [settings, setSettings] = useState(false);
  // Generate: the ticked items, and the Listing pop-up after generating.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [listing, setListing] = useState<string[] | null>(null), [genErrs, setGenErrs] = useState<Record<string, string[]>>({});
  const [genBusy, setGenBusy] = useState(false);
  // Photos: the OS Photos folder (chosen once; Arc may ask to allow it again), and the open inbox.
  const [folderAsk, setFolderAsk] = useState<FolderState | null>(null);
  const [inboxDir, setInboxDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [inboxPre, setInboxPre] = useState<string | undefined>(); // opened from an item: that item is picked already
  const openInbox = async (itemId?: string) => {
    setInboxPre(itemId);
    const f = await photoFolder();
    if (f.state === "ok") setInboxDir(f.dir); else setFolderAsk(f);
  };
  // The batch's next step: Ship, Arrived or Check.
  const [lostRefund, setLostRefund] = useState<string | null>(null);
  const batchStep = (b: StockBatch) => {
    const a = batchAction(b);
    if (a === "Refund") setLostRefund(b.id); else if (a === "Ship") setShipping(b.id); else if (a === "Arrived") setArriving(b.id); else if (a === "Check") setChecking(b.id);
  };
  const findRef = useRef<HTMLInputElement>(null);

  // Generate these items one after another (Regenerate: only their failed platforms), then show what the AI wrote.
  const runGenerate = async (its: StockItem[], regen = false) => {
    if (!data || genBusy || !its.length) return;
    const f = await photoFolder();
    if (f.state !== "ok") { setFolderAsk(f); setToast("Allow OS Photos, then press Generate again"); return; }
    setGenBusy(true); setPicked(new Set());
    // Straight away: a message at the bottom, and Generating… on the items (the server confirms it as it starts).
    setToast(`Generating ${its.length} item${its.length === 1 ? "" : "s"}…`);
    const now = new Date().toISOString(), ids = new Set(its.map((i) => i.id));
    setData((d) => d && { ...d, items: d.items.map((i) => (ids.has(i.id) ? { ...i, generating_at: now } : i)) });
    // Everything about the run lands in the Listing pop-up, reasons included (Eryk, 13 Dec: one box, not a long toast).
    const shown: string[] = [], errs: Record<string, string[]> = {};
    for (const it of its) {
      try {
        const r = await generateItem(it, f.dir, regen ? genState(it, data).failed : undefined);
        if (r.failed.length) errs[it.id] = r.failed.map((p) => `${p}: ${r.errors[p] ?? "failed"}`);
      } catch (e: any) { errs[it.id] = [String(e?.message || "Generate failed").replace(`${it.code}: `, "")]; }
      shown.push(it.id);
      await refresh();
    }
    setGenBusy(false);
    const n = Object.keys(errs).length;
    setToast(n ? `${n} didn't generate` : `Generated ${shown.length}`);
    setGenErrs(errs); setListing(shown);
  };

  // ⌘K jumps to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); findRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Loads can overlap; an older one finishing late must not put old data back.
  const loadNo = useRef(0), shownNo = useRef(0);
  const refresh = useCallback(async () => {
    const no = ++loadNo.current;
    try { const d = await loadStock(); if (no < shownNo.current) return; shownNo.current = no; setData(d); setLoadError(null); }
    catch (e: any) { setLoadError(e?.message || "Couldn't load stock."); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Alex and Eryk see each other's changes straight away.
  useEffect(() => {
    const ch = supabase.channel("stock-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_items" }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_batches" }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_payments" }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_listings" }, () => refresh())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    // Long messages (a generate error) stay up long enough to read.
    const t = setTimeout(() => setToast(null), Math.max(2400, toast.length * 60));
    return () => clearTimeout(t);
  }, [toast]);

  const items = data?.items ?? [];
  const batchById = useMemo(() => new Map((data?.batches ?? []).map((b) => [b.id, b])), [data]);
  const group = GROUPS.find((g) => g.key === filter)!;
  const inGroup = (it: StockItem, g: (typeof GROUPS)[number]) => (g.statuses as readonly string[]).includes(it.status);
  // Sold resets on the 1st (Eryk, 8 Dec; mockup v61–62): this month's sales; earlier months are archived, still searchable.
  const soldOn = (it: StockItem) => data?.sales.find((x) => x.item_id === it.id)?.sold_on;
  const recentSale = (it: StockItem) => { const d = soldOn(it); return !d || thisMonth(d); };
  // Sold but still live elsewhere: needs attention (gold streak, To take down in its pop-up)
  const toTakeDown = (it: StockItem) => it.status === "sold" && !!data?.up.some((u) => u.item_id === it.id);

  // Removed resets on the 1st too (Eryk, 8 Dec): this month's exits
  const recentExit = (it: StockItem) => !it.exit_date || thisMonth(it.exit_date);
  const binView = bin && !q.trim();
  const ticks = filter === "Generate" && !q && !binView, noInfo = filter === "Orders" && !q.trim() && !binView;
  const list = q.trim()
    ? items.filter((it) => `${it.name} ${it.code} ${it.sku ?? ""} ${data?.batches.find((b) => b.id === it.batch_id)?.order_no ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))
    : binView ? items.filter((it) => REMOVED.includes(it.status) && recentExit(it)).sort((a, b) => (b.exit_date ?? "").localeCompare(a.exit_date ?? ""))
    : items.filter((it) => inGroup(it, group) && (group.key !== "Sold" || recentSale(it)))
      .sort((a, b) => group.key === "Sold" ? (soldOn(b) ?? "").localeCompare(soldOn(a) ?? "") : 0);
  const today = new Date();

  return (
    <div className={s.root}>
      <div className={s.bar}><h2 className={s.h2}>Stock</h2></div>

      <div className={s.filterrow}>
        <div className={s.filters}>
          {GROUPS.map((g) => (
            <button key={g.key} className={cx(s.f, filter === g.key && !q && !bin && s.on)} style={{ "--c": g.colour } as React.CSSProperties} onClick={() => { setFilter(g.key); setBin(false); setQ(""); }}>
              <span className={s.dot} />{g.key}<span className={s.n}>{items.filter((it) => inGroup(it, g) && (g.key !== "Sold" || recentSale(it))).length}</span>
            </button>
          ))}
        </div>
        <div className={s.rside}>
          <span className={s.tot} title="Items in stock: from arrival until they exit">{items.filter(inStock).length} in stock</span>
          <button className={cx(s.x, bin && s.xon)} onClick={() => { setBin((b) => !b); setQ(""); }} aria-label="Removed items" title="Removed items" aria-pressed={bin}><Trash2 className="w-4 h-4" /></button>
          <button className={s.x} onClick={() => setSettings(true)} aria-label="Stock settings" title="Settings"><Wrench className="w-4 h-4" /></button>
          <button className={s.x} onClick={() => setWallet(true)} aria-label="Neokyo wallet" title="Neokyo wallet"><Wallet className="w-4 h-4" /></button>
        </div>
      </div>


      {filter === "Photos" && !q && !bin && data && (
        <div className={s.ctx}>
          <p>{items.filter((it) => it.status === "photos").length} items waiting</p>
          <button className={s.ib} onClick={() => openInbox()} aria-label="Open photo inbox" title="Photo inbox"><Folder className="w-4 h-4" /></button>
        </div>
      )}

      {filter === "Orders" && !q && !bin && data && data.batches.length > 0 && (
        <BatchList data={data} onOpen={(b) => setOpenBatch(b.id)} onAction={batchStep} />
      )}

      {/* Table layout (Eryk, 13 Dec sketch): every column but Item the same width, all centred. The tick column only on Generate;
          Orders has no Stage column, its batch and piece sit in Batch. */}
      <div className={cx(s.list, s.tbl, !ticks && s.nock, noInfo && s.noinfo)}>
        <div className={s.rowh}>
          {ticks && <span />}<span className={s.lbl}>ID / SKU</span><span className={cx(s.lbl, s.l)}>Item</span><span className={s.lbl}>Batch</span><span className={s.lbl}>Status</span>
          {!noInfo && <span className={s.lbl}>{binView ? "Why" : "Stage"}</span>}
          <span className={s.lbl}>Since</span><span className={s.lbl}>{binView ? "Loss" : filter === "Sold" && !q ? "Sold" : "Price"}</span>
          <span className={s.lbl}>Sites</span>
        </div>
        {loadError ? (
          <div className={s.empty}>{loadError}</div>
        ) : !data ? (
          <div className={s.empty}>Loading…</div>
        ) : list.length === 0 ? (
          <div className={s.empty}>Nothing here.</div>
        ) : list.map((it) => {
          const batch = it.batch_id ? batchById.get(it.batch_id) : undefined;
          const since = differenceInCalendarDays(today, parseISO(it.status_since));
          const price = priceOf(it, data);
          // Needs attention: a ladder step due (the next stage's colour) or a warehouse shipping bill to type (gold).
          const draft = hasDraft(it), due = (it.status === "live" && liveInfo(it, data).dueIn <= 0) || it.wh_ship_due || toTakeDown(it) || draft;
          const upOn = data.up.filter((u) => u.item_id === it.id).length;
          return (
            <div key={it.id} className={cx(s.r, s.click, due && s.due)} style={due ? ({ "--g": it.wh_ship_due || toTakeDown(it) || draft ? "#e8c547" : NEXT_COLOUR[it.stage ?? ""] } as React.CSSProperties) : undefined} title={it.wh_ship_due ? "Shipping to the warehouse due" : toTakeDown(it) ? "Still live elsewhere: take it down" : draft ? "Drafted: upload it" : undefined} role="button" tabIndex={0} onClick={() => setOpenItem(it.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpenItem(it.id); }}>
              {/* Generate: a tick to generate several in one go (not while it's generating) */}
              {filter === "Generate" && !q && it.status === "generate" && genState(it, data).state !== "generating" ? (
                <button className={s.rtick} aria-pressed={picked.has(it.id)} aria-label={`Select ${it.name}`}
                  onClick={(e) => { e.stopPropagation(); setPicked((p) => { const n = new Set(p); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; }); }}>
                  <span className={s.box} />
                </button>
              ) : ticks ? <span /> : null}
              <span className={cx(s.mono, s.id)}>{it.sku || it.code}</span>
              <span className={s.nm}><span className={s.nmt}>{it.name}</span></span>
              {/* Batch: the batch, and which piece of a bundle beside it; on Live the batch alone */}
              <span className={cx(s.pc, (it.status === "live" || it.status === "taken_down") && s.solo)}>
                <span>{batch && <BatchTag batch={batch} data={data} />}</span>
                {it.status !== "live" && it.status !== "taken_down" && <span><PiecePill item={it} /></span>}
              </span>
              <span className={s.st}><StatusChip status={it.status} item={REMOVED.includes(it.status) ? it : undefined} /></span>
              {!noInfo && <span className={s.info}>{binView ? <span className={s.sub} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{whyOf(it) ?? "—"}</span> : infoFor(it, batch, data, data.categories.find((c) => c.id === it.category_id)?.name)}</span>}
              <span className={s.since} title={`${since} days in ${REMOVED.includes(it.status) ? exitLabel(it) : STATUS_LABEL[it.status]}`}>{since}d</span>
              {/* an order's "~£" price is an estimate: grey, like the panel's headline (Eryk, 26 Nov) */}
              <span className={s.pr}>{binView ? (lossOf(it) ? <span style={{ color: "#fca5a5" }}>−{gbp(lossOf(it))}</span> : <span className={s.dash}>—</span>) : price == null ? <span className={s.dash}>—</span> : price.startsWith("~") ? <span className={s.est}>{price}</span> : price}</span>
              <span className={s.plat}>{it.status === "sold"
                ? (() => { const x = data.sales.find((y) => y.item_id === it.id);
                    return <span className={s.pcount}>{data.platforms.find((p) => p.id === x?.platform_id)?.name ?? "—"}</span>; })()
                : it.status === "live" || it.status === "taken_down"
                ? <span className={s.pcount} title={`Live on ${upOn} of ${data.platforms.length}`}><b>{upOn}</b>/{data.platforms.length} live</span>
                : <span className={s.dash}>—</span>}</span>
            </div>
          );
        })}
      </div>

      {filter === "Generate" && picked.size > 0 ? (
        <div className={s.dock} style={{ justifyContent: "center" }}>
          <button className={s.genbtn} disabled={genBusy} onClick={() => runGenerate(items.filter((i) => picked.has(i.id)))}>Generate {picked.size}</button>
          <button className={s.addbtn} onClick={() => setPicked(new Set())} aria-label="Clear selection" title="Clear selection"><X className="w-4 h-4" /></button>
        </div>
      ) : (
      <div className={s.dock}>
        <div className={s.findbar}>
          <Search className="w-[15px] h-[15px] text-[#8a8a8a]" strokeWidth={2} />
          <input ref={findRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an item by name, ID or SKU" autoComplete="off" />
          <span className={s.k}>{q.trim() ? `${list.length} found` : "⌘K"}</span>
        </div>
        <button className={s.addbtn} onClick={() => setAdding(true)} aria-label="Add stock" title="Add stock">
          <Plus className="w-[18px] h-[18px]" strokeWidth={2} />
        </button>
      </div>
      )}

      {data && openBatch && (() => {
        const b = data.batches.find((x) => x.id === openBatch);
        return b ? <BatchPanel batch={b} data={data} onClose={() => setOpenBatch(null)}
          onOpenItem={(id) => { setOpenBatch(null); setOpenItem(id); }} onAction={batchStep} onChanged={(msg) => { setToast(msg); refresh(); }} /> : null;
      })()}

      {data && openItem && (() => {
        const it = data.items.find((x) => x.id === openItem);
        return it ? <ItemPanel item={it} data={data} onClose={() => setOpenItem(null)} onChanged={(msg) => { if (msg) setToast(msg); refresh(); }} onOpenInbox={openInbox}
          onGenerate={(regen) => { setOpenItem(null); runGenerate([it], regen); }} /> : null;
      })()}

      {data && shipping && (() => {
        const b = data.batches.find((x) => x.id === shipping);
        return b ? <ShipDialog batch={b} reopen={sourceOf(b, data).kind === "imported"} currency={sourceOf(b, data).kind === "imported" ? sourceOf(b, data).currency : undefined} onClose={() => setShipping(null)}
          onShipped={(next) => { setShipping(null); setToast(next ? `${b.proxy} ${b.number} shipped. ${b.proxy} ${next} is collecting` : `${b.proxy} ${b.number} shipped`); refresh(); }} /> : null;
      })()}
      {lostRefund && data && (() => {
        const b = data.batches.find((x) => x.id === lostRefund);
        return b ? <LostRefundDialog batch={b} data={data} onClose={() => setLostRefund(null)} onSaved={(msg) => { setLostRefund(null); setToast(msg); refresh(); }} /> : null;
      })()}

      {data && arriving && (() => {
        const b = data.batches.find((x) => x.id === arriving);
        // As in the mockup: once it's arrived, the arrival check opens straight away.
        return b ? <ArriveDialog batch={b} onClose={() => setArriving(null)}
          onArrived={async () => { setArriving(null); setToast(`Batch ${b.number} arrived`); await refresh(); setChecking(b.id); }} /> : null;
      })()}

      {data && checking && (() => {
        const b = data.batches.find((x) => x.id === checking);
        return b ? <CheckDialog batch={b} data={data} onClose={() => setChecking(null)}
          onSaved={(msg) => { setChecking(null); setToast(msg); refresh(); }} /> : null;
      })()}

      {folderAsk && (
        <PhotoFolderDialog folder={folderAsk} onClose={() => setFolderAsk(null)} onReady={(dir) => { setFolderAsk(null); setInboxDir(dir); }} />
      )}
      {data && inboxDir && (
        <PhotoInbox dir={inboxDir} data={data} preItemId={inboxPre} onClose={() => setInboxDir(null)} onSorted={(msg) => { setInboxDir(null); setToast(msg); refresh(); }} />
      )}

      {adding && data && (
        <AddStockDialog
          data={data}
          onClose={() => setAdding(false)}
          onAdded={(another) => { refresh(); if (another) setToast("Added"); }}
        />
      )}

      {listing && data && <ListingDialog ids={listing} data={data} errors={genErrs} onClose={() => setListing(null)} onCopied={setToast} />}
      {settings && data && <SettingsDialog data={data} onClose={() => setSettings(false)} onSaved={(msg) => { setToast(msg); refresh(); }} />}
      {wallet && data && <WalletDialog data={data} onClose={() => setWallet(false)} onSaved={(msg) => { setWallet(false); setToast(msg); refresh(); }} />}

      {toast && typeof document !== "undefined" && createPortal(
        <div className={cx(s.root, s.toast)} role="status"><Check className="w-[14px] h-[14px]" strokeWidth={3} /><span>{toast}</span></div>,
        document.body,
      )}
    </div>
  );
}
