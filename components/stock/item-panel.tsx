"use client";

// The item panel (mockup: slide()). Built so far: Paid, In transit, To check (Damaged / Kept / Ready),
// Prep (job ticks + measuring form) and Photos. Tabs: Overview, Photos, Details (+ history).
import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Calendar, Ship, Truck, Package, Tag, History, Camera, ChevronDown, Check, Wind, Scissors, Ruler, Pencil, Folder, MoreHorizontal, EyeOff, Trash2, ArrowUpRight } from "lucide-react";
import { OrderRefundedDialog } from "./batches";
import { SaleDialog, HowPill } from "./sold";
import { photoFolder, itemPhotos, FolderState } from "@/lib/photos";
import { PhotoFolderDialog } from "./photos";
import { ListingBody } from "./generate";
import { LiveOverview, PlatformPills, LiveFoot, StageDialog, PillDialog } from "./live";
import { PaidByPick, walletPay } from "./wallet";
import { StockData, StockItem, LogEntry, Needs, Job, saveNotes, itemHistory, logLine, trackingUrl, gbp, atHome, checkItems, costsWaiting, setJobDone, setNeed, setFree, updateItem, landedCosts, sendInvoice, genState, aiPhotoNames, setAiPhotos, markUploaded, cleanLink, saveUploadSite, uploadSitesNow, UploadSite, Stage, addShipping, shipShare, howSold, returnSale, soldTakenDown, stageReached, STAGE_NAME, REMOVED, lossOf, removeItem, restoreItem, saveSaleCost } from "@/lib/stock";
import { StatusChip, BatchTag, PiecePill, FloorIcon, ModalHead, Confirmation, cx, dateLabel } from "./ui";
import { NeedTicks } from "./batches";
import s from "./stock.module.css";

type Tab = "overview" | "photos" | "listing" | "details";

export function ItemPanel({ item, data, onClose, onChanged, onOpenInbox, onGenerate }: {
  item: StockItem;
  data: StockData;
  onClose: () => void;
  /** Something was saved: refresh, and show the message if there is one. */
  onChanged: (msg?: string) => void;
  /** Opens the photo inbox (Photos items). */
  onOpenInbox?: (itemId?: string) => void;
  /** Generate: generate this item (regen = only its failed platforms). */
  onGenerate?: (regen: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [notes, setNotes] = useState(item.notes ?? "");
  const [histOpen, setHistOpen] = useState(false);
  const [hist, setHist] = useState<LogEntry[] | null>(null);
  const batch = item.batch_id ? data.batches.find((b) => b.id === item.batch_id) : undefined;
  const category = data.categories.find((c) => c.id === item.category_id)?.name;
  const isOrder = ["paid", "in_transit", "to_check"].includes(item.status);
  // Mark as free / paid: on a batch item from Paid until Photos (Eryk, 14 Dec)
  const canFree = !!item.batch_id && ["paid", "in_transit", "to_check", "prep", "photos"].includes(item.status);
  const [pop, setPop] = useState<null | "ready" | "kept">(null);
  const [sent, setSent] = useState<{ cost: number; to: string } | null>(null);
  const [editing, setEditing] = useState<EditField | null>(null);
  const [busy, setBusy] = useState(false);
  const gen = item.status === "generate" ? genState(item, data) : null;
  // Live: the "what changed?" pop-up for a stage, and a tapped platform pill.
  const isLive = item.status === "live" || item.status === "taken_down";
  const [stagePop, setStagePop] = useState<Stage | null>(null);
  // Sold (mockup): Sale on a Live item opens Record a sale; a sold item shows its sale and can be Returned.
  const [selling, setSelling] = useState(false);
  const sale = item.status === "sold" ? data.sales.find((x) => x.item_id === item.id) : undefined;
  const pname = (id: string | null) => data.platforms.find((x) => x.id === id)?.name ?? "";
  const stillUp = item.status === "sold" ? data.up.filter((u) => u.item_id === item.id) : [];
  const [pillPop, setPillPop] = useState<string | null>(null);
  const [shipPop, setShipPop] = useState(false);
  // ⋯ → Order refunded (mockup v49–51): this item's order, a bundle all at once
  const [menu, setMenu] = useState(false);
  const [refunding, setRefunding] = useState(false);
  // Remove from stock (mockup v56): the bin in the foot of an in-stock item; Restore on a removed one.
  const [removing, setRemoving] = useState(false);
  const removable = ["prep", "photos", "generate", "upload", "live", "taken_down"].includes(item.status);
  const gone = REMOVED.includes(item.status) && item.status !== "refunded";
  // Lost items come back with the batch (⋯ → Turned up), not one by one
  const restorable = gone && item.status !== "lost";
  const trash = removable ? <button className={s.ib} onClick={() => setRemoving(true)} aria-label="Remove" title="Remove"><Trash2 className="w-4 h-4" /></button> : null;
  const listings = data.listings.filter((l) => l.item_id === item.id);
  // Upload (mockup): ticks for where it went up, its listed price and estimated sale. Uploaded waits until filled in.
  const [up, setUp] = useState<{ listed: string; est: string }>({ listed: item.listed_price != null ? String(item.listed_price) : "", est: item.est_sale != null ? String(item.est_sale) : "" });
  // Each site is set from its pill (Eryk, 20 Dec; mockup v105): drafted or uploaded, with its link. Saved as it's set.
  const sites = item.upload_sites ?? {}, marked = (all: Record<string, UploadSite>) => Object.keys(all).filter((k) => data.platforms.some((p) => p.id === k));
  const [sitePop, setSitePop] = useState<string | null>(null);
  const num = (v: string) => { const n = parseFloat(v.replace(/[£,\s]/g, "")); return Number.isFinite(n) ? n : null; };
  // Uploaded (Eryk, 22 Dec): every site marked, drafted or uploaded, goes up together. Needs the listed price.
  const upReady = marked(sites).length > 0 && (num(up.listed) ?? 0) > 0;
  // Prices are kept as they're typed, so saving a site's pop-up doesn't lose them.
  const savePrices = () => { updateItem(item.id, { listed_price: num(up.listed), est_sale: num(up.est) }).catch(() => {}); };
  const uploaded = async (just: Record<string, UploadSite> = {}) => {
    if (busy || !((num(up.listed) ?? 0) > 0)) return;
    setBusy(true);
    try {
      const all = { ...(await uploadSitesNow(item.id)), ...just }, ids = marked(all);
      if (!ids.length) throw new Error("Mark a site first.");
      const links: Record<string, string> = {};
      for (const id of ids) links[id] = cleanLink(all[id]?.link ?? "") ?? "";
      await markUploaded(item, ids, num(up.listed)!, num(up.est), links); onChanged("Uploaded. Clock started"); onClose(); }
    catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
    finally { setBusy(false); }
  };

  const waiting = batch ? costsWaiting(batch, data) : null;
  // To check, one item at a time (mockup ic-dam / ic-kept / ic-ready)
  const check = async (o: Parameters<typeof checkItems>[1] extends Map<string, infer O> ? O : never, msg: string) => {
    if (!batch || busy) return;
    setBusy(true);
    try { await checkItems(batch, new Map([[item.id, o]])); setPop(null); onChanged(msg); }
    catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
    finally { setBusy(false); }
  };

  useEffect(() => { setNotes(item.notes ?? ""); }, [item.id, item.notes]);
  useEffect(() => { setTab("overview"); setHistOpen(false); setHist(null); }, [item.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openHistory = async () => {
    const open = !histOpen;
    setHistOpen(open);
    if (open) { try { setHist(await itemHistory(item.id)); } catch { setHist([]); } }
  };
  // Notes save when the box loses focus, and also when the panel closes or switches item (Esc never blurs the box).
  // After saving, the list reloads, so reopening the item shows the new notes.
  const notesRef = useRef({ id: item.id, saved: item.notes ?? "", text: notes });
  notesRef.current.text = notes;
  const flushNotes = () => {
    const n = notesRef.current;
    if (n.text === n.saved) return;
    n.saved = n.text;
    saveNotes(n.id, n.text).then(() => onChanged()).catch(() => onChanged("Couldn't save the notes"));
  };
  useEffect(() => { notesRef.current = { id: item.id, saved: item.notes ?? "", text: item.notes ?? "" }; return flushNotes; }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNotesIfChanged = flushNotes;

  // The headline: an order shows its rough price so far (paid + its two bank fees), marked "~".
  const rough = (item.paid ?? 0) + (item.non_gbp_fee ?? 0) + (item.purchase_fee ?? 0);
  const loss = gone ? lossOf(item) : 0;
  const headline = sale ? <span className={s.hl}><b>{gbp(sale.sold_price)}</b> sold</span>
    : loss > 0 ? <span className={s.hl} style={{ color: "#fca5a5" }}><b style={{ color: "#fca5a5" }}>−{gbp(loss)}</b> loss</span>
    : isOrder && (item.paid != null || item.non_gbp_fee != null || item.purchase_fee != null)
    ? <span className={s.hl}><b className={s.muted}>{item.item_cost != null ? gbp(item.item_cost) : (item.source === "wholesale" ? "" : "~") + gbp(rough)}</b></span>
    : null;

  // A Details row. With `edit`, a very faint pencil follows the value (Eryk, 25 Nov) and the row shows even when empty.
  const row = (k: string, v: string | null | undefined, edit?: EditField | false) => {
    const empty = v === null || v === undefined || v === "";
    if (empty && !edit) return null;
    return (
      <div className={s.kvr}><span>{k}</span>
        {/* pencil on the left of the value, so values line up with the other rows (Eryk, 26 Nov) */}
        <span className={s.kvv}>{edit && (
          <button className={s.pen} onClick={() => (edit === "name" ? focusName() : setEditing(edit))} aria-label={`Change ${k.toLowerCase()}`} title="Change"><Pencil className="w-3 h-3" /></button>
        )}{empty ? "—" : v}</span>
      </div>
    );
  };
  const group = (title: string, rows: (React.ReactNode | null)[]) => rows.some(Boolean) ? <div className={s.kvg}><span className={s.lbl}>{title}</span>{rows.map((r, i) => <Fragment key={i}>{r}</Fragment>)}</div> : null;

  const cells: [React.ReactNode, string, string][] = [
    [<Package key="i" className="w-4 h-4" />, "Final landing cost", item.item_cost != null && !isOrder ? gbp(item.item_cost) : "—"],
    [<Tag key="i" className="w-4 h-4" />, "Item's price", item.source === "imported" || item.source === "wholesale" ? (item.paid != null ? gbp(item.paid) : "—") : (item.item_cost != null ? gbp(item.item_cost) : "—")],
    [<FloorIcon key="i" />, "Floor price", item.floor_price != null && !isOrder ? gbp(item.floor_price) : "—"],
    [<Calendar key="i" className="w-4 h-4" />, "Date added", item.date_added ? dateLabel(item.date_added) : "—"],
  ];

  return createPortal(
    <div className={s.root}>
      <div className={s.pscrim} onClick={onClose} />
      <aside className={s.slide} role="dialog" aria-modal="true" aria-label="Item">
        <div className={s.shead}>
          <div className={s.idrow}>
            <span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span>
            <OpenLinks item={item} data={data} />
            {/* Generate: Generating… / Failed in the header (Eryk, 30 Nov) */}
            {/* Warehouse shipping still to type (Alex, 3 Dec): the pill opens the bill */}
            {item.wh_ship_due && isOrder && <button className={cx(s.chip, s.warn)} style={{ marginLeft: 10, border: 0, cursor: "pointer" }} onClick={() => setShipPop(true)}>Shipping due</button>}
            {/* Sold but still live elsewhere (Eryk, 8 Dec; mockup v63): the pill until each platform is ticked off */}
            {stillUp.length > 0 && <span className={cx(s.chip, s.warn)} style={{ marginLeft: 10 }}>To take down</span>}
            {gen?.state === "generating" && <span className={s.chip} style={{ "--c": "#8a8f98", marginLeft: 10 } as React.CSSProperties} role="status">Generating…</span>}
            {gen?.state === "failed" && <span className={cx(s.chip, s.bad)} style={{ marginLeft: 10 }} title={`${gen.failed.join(", ")} didn't generate`}>Failed</span>}
            <span style={{ flex: 1 }} />
            {((item.status === "paid" && item.order_ref) || canFree) && (
              <span className={s.owrap}>
                <button className={cx(s.x, menu && s.xon)} onClick={() => setMenu((m) => !m)} aria-label="More" aria-haspopup="menu" aria-expanded={menu}><MoreHorizontal className="w-[18px] h-[18px]" /></button>
                {menu && <span className={s.omenu} role="menu" style={{ left: "auto", right: 0 }}>
                  {item.status === "paid" && item.order_ref && <button role="menuitem" onClick={() => { setMenu(false); setRefunding(true); }}>Order refunded</button>}
                  {/* One click either way, no pop-up (Eryk, 14 Dec) */}
                  {canFree && <button role="menuitem" onClick={async () => {
                    setMenu(false);
                    try { const code = await setFree(item, data, !item.free); onChanged(item.free ? `Back to ${code} · paid` : `Now ${code} · Free`); }
                    catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
                  }}>{item.free ? "Mark as paid" : "Mark as free"}</button>}
                </span>}
              </span>
            )}
            <button className={s.x} onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className={s.sbody}>
          <div className={s.ptop}><span className={s.pname}><NameEdit item={item} onChanged={onChanged} /><PiecePill item={item} /></span>{headline}</div>
          <div className={s.liverow}>
            {item.status === "upload" ? <><span className={s.stl}>Upload:</span>{data.platforms.map((p) => (
                <button key={p.id} type="button" className={cx(s.pchip, sites[p.id]?.st === "up" && s.on, sites[p.id]?.st === "draft" && s.dr)} onClick={() => setSitePop(p.id)}
                  title={`${p.name}: ${sites[p.id]?.st === "up" ? "uploaded" : sites[p.id]?.st === "draft" ? "drafted" : "not yet"}`}>{p.name}</button>
              ))}</>
              : isLive ? <PlatformPills item={item} data={data} onPick={setPillPop} />
              : sale ? <><span className={s.stl}>Sold:</span>{sale.platform_id && <span className={cx(s.pchip, s.on)} style={{ cursor: "default" }}>{pname(sale.platform_id)}</span>}<HowPill how={sale.how_sold} bundle={sale.bundle_code} /></>
              : <StatusChip status={item.status} item={gone ? item : undefined} />}
            {isOrder && batch && <BatchTag batch={batch} data={data} />}
          </div>
          <div className={s.ptabs} role="tablist">
            {(["overview", "photos", ...(listings.some((l) => !l.failed) ? ["listing"] : []), "details"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>
            ))}
          </div>

          {tab === "overview" ? (
            <>
              {item.status === "in_transit" && batch && (batch.shipped_on || batch.carrier) && (
                <div className={s.ov}>
                  {batch.shipped_on && <div className={s.irow}><Ship className="w-4 h-4" /><span>{dateLabel(batch.shipped_on)}</span></div>}
                  {batch.carrier && <div className={s.irow}><Truck className="w-4 h-4" /><span>{batch.carrier}</span></div>}
                </div>
              )}
              {isLive && <LiveOverview item={item} data={data} onStage={setStagePop} />}
              {sale && (() => {
                const reached = stageReached(item.stage), h = howSold(item, sale.sold_price);
                return (
                  <div className={s.ov} style={{ gap: 14 }}>
                    <div className={s.tbar} aria-label={`Sold at ${item.stage ? STAGE_NAME[item.stage] : "the start"}`}>
                      <div className={cx(s.track, s.grad)}>
                        <span className={s.rest} style={{ width: `${100 - reached * 25}%` }} />
                        {[25, 50, 75].map((x) => <span key={x} className={s.cut} style={{ left: `${x}%` }} />)}
                      </div>
                    </div>
                    {h.pct != null && <div className={s.irow}><Tag className="w-4 h-4" /><span>{h.pct}% of listed</span></div>}
                    <div className={s.irow}><Calendar className="w-4 h-4" /><span>{dateLabel(sale.sold_on)}</span></div>
                    {stillUp.length > 0 && (
                      <div className={s.irow} title="Take down elsewhere"><EyeOff className="w-4 h-4" />
                        <div className={s.cbrow}>
                          {stillUp.map((u) => (
                            <button key={u.id} className={s.tick} aria-pressed={false} aria-label={`Taken down from ${pname(u.platform_id)}`} disabled={busy}
                              onClick={async () => { setBusy(true); try { await soldTakenDown(item, u.platform_id, data); onChanged(`Taken down from ${pname(u.platform_id)}`); } catch (e: any) { onChanged(e?.message || "Couldn't save it."); } setBusy(false); }}>
                              {pname(u.platform_id)}<span className={s.box} />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              {item.status === "upload" && (
                <div className={s.ov} style={{ gap: 14 }}>
                  <div className={s.g2}>
                    <label className={s.fo}><span>Listed £</span><input className={s.inp} inputMode="decimal" aria-label="Listed price" value={up.listed} onChange={(e) => setUp({ ...up, listed: e.target.value })} onBlur={savePrices} /></label>
                    <label className={s.fo}><span>Est. sale £</span><input className={s.inp} inputMode="decimal" aria-label="Estimated sale" value={up.est} onChange={(e) => setUp({ ...up, est: e.target.value })} onBlur={savePrices} /></label>
                  </div>
                </div>
              )}
              {item.status === "prep" ? (
                <PrepForm item={item} data={data} notes={notes} setNotes={setNotes} saveNotes={saveNotesIfChanged} onChanged={onChanged} />
              ) : (
                <label className={s.notes}>
                  <span className={s.lbl}>Notes</span>
                  <textarea className={s.inp} rows={8} aria-label="Notes" value={notes}
                    onChange={(e) => setNotes(e.target.value)} onBlur={saveNotesIfChanged} />
                </label>
              )}
              <div className={s.strip}>
                {cells.map(([ic, t, v]) => <div key={t} title={t}>{ic}<span className={s.sr}>{t}</span><span>{v}</span></div>)}
              </div>
            </>
          ) : tab === "photos" ? (
            <PhotosTab item={item} pickable={gen?.state === "ready" || gen?.state === "failed"} onChanged={onChanged} />
          ) : tab === "listing" ? (
            <div className={s.ov}><ListingBody rows={listings} onCopied={(m) => onChanged(m)} /></div>
          ) : (
            <div className={s.kvwrap}>
              {atHome(item) && <Location item={item} onChanged={onChanged} />}
              {(item.source === "imported" || item.source === "wholesale") && group("Order", [
                row("Batch", batch ? String(batch.number) : null), row("Source", batch?.proxy), row("Bought on", item.bought_on, "bought_on"),
                // What was paid can be corrected until the check sets the final cost from it.
                row("Paid", item.paid != null ? gbp(item.paid) : null, isOrder && "paid"),
                row("Non-GBP fee", item.non_gbp_fee != null ? gbp(item.non_gbp_fee) : null, isOrder && "non_gbp_fee"),
                row(item.source === "wholesale" ? "Checkout fee" : "Purchase fee", item.purchase_fee != null ? gbp(item.purchase_fee) : null, isOrder && "purchase_fee"),
                (() => { const w = shipShare(item, data); return w.gbp ? row("Warehouse shipping", (w.est ? "~" : "") + gbp(w.gbp)) : null; })(),
              ])}
              {sale && group("Sale", [
                row("Sold for", gbp(sale.sold_price)),
                row("How it sold", sale.bundle_code ? `Bundle ${sale.bundle_code} · ${sale.how_sold ?? ""}` : (() => { const h = howSold(item, sale.sold_price); return `${sale.how_sold ?? h.label}${h.pct != null ? ` · ${h.pct}% of listed` : ""}`; })()),
                row("Platform", pname(sale.platform_id)),
                row("Fees", gbp(sale.fees ?? 0), "fees"), row("Shipping", gbp(sale.shipping ?? 0), "shipping"),
                item.item_cost != null ? row("Profit", gbp(sale.sold_price - item.item_cost - (sale.fees ?? 0) - (sale.shipping ?? 0))) : null,
              ])}
              {group("Dates", [row("Added", item.date_added ? dateLabel(item.date_added) : null)])}
              {group("Item", [
                row("Name", item.name, "name"), row("Category", category, "category_id"), row("Brand", item.brand, "brand"),
                ["imported", "wholesale"].includes(item.source) ? null
                  : item.source === "donated" ? row("Sourced from", item.bought_on || "Donated", "bought_on") // says Donated, not — (Eryk, 3 Dec)
                  : row("Sourced from", item.bought_on, "bought_on"),
                // One-off: its price can be added or changed later (Eryk, 2 Dec)
                item.source === "online" ? row("Item cost", item.item_cost != null ? gbp(item.item_cost) : null, "item_cost") : null,
                item.size ? row("Size", item.size, "size") : null,
              ])}
              <div>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button className={s.histbtn} onClick={openHistory} aria-expanded={histOpen} aria-label="History" title="History"><History className="w-5 h-5" /></button>
                </div>
                {histOpen && (
                  <div>
                    {!hist ? <div className={s.hist}><span className={s.hd}>Loading…</span></div>
                      : hist.map((h, i) => (
                        <div key={i} className={s.hist}>
                          <span className={s.hd}>{new Date(h.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                          <span>{logLine(h)}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {item.status === "in_transit" && batch?.tracking && (
          <div className={s.foot}>
            <a className={cx(s.btn)} href={trackingUrl(batch.tracking)} target="_blank" rel="noreferrer">Track parcel ↗</a>
          </div>
        )}
        {item.status === "photos" && onOpenInbox && (
          <div className={s.foot}>
            {trash}<span style={{ flex: 1 }} />
            <button className={s.ib} onClick={() => onOpenInbox(item.id)} aria-label="Open photo inbox" title="Photo inbox"><Folder className="w-4 h-4" /></button>
          </div>
        )}
        {gen && gen.state !== "generating" && onGenerate && (
          <div className={s.foot}>
            {trash}<span style={{ flex: 1 }} />
            <button className={s.btn} style={{ flex: "0 1 200px" }} onClick={() => onGenerate(gen.state === "failed")}>{gen.state === "failed" ? "Regenerate" : "Generate"}</button>
          </div>
        )}
        {item.status === "live" && (
          <div className={s.foot}>{trash}<LiveFoot item={item} busy={busy} onStage={setStagePop} onChanged={onChanged} /><button className={s.btnw} style={{ flex: "0 1 160px" }} disabled={busy} onClick={() => setSelling(true)}>Sale</button></div>
        )}
        {sale && (
          <div className={s.foot}>
            <button className={s.btn} style={{ flex: 1 }} disabled={busy}
              onClick={async () => { setBusy(true); try { await returnSale(item, data); onChanged("Sale undone. Back to Upload to relist"); } catch (e: any) { onChanged(e?.message || "Couldn't save it."); } setBusy(false); }}>Returned</button>
          </div>
        )}
        {item.status === "upload" && (
          <div className={s.foot}>
            {trash}<span style={{ flex: 1 }} />
            <button className={s.btn} style={{ flex: "0 1 200px" }} disabled={!upReady || busy} onClick={() => uploaded()}>Uploaded</button>
          </div>
        )}
        {(item.status === "prep" || item.status === "taken_down") && <div className={s.foot}>{trash}</div>}
        {restorable && (
          <div className={s.foot}>
            <button className={s.btn} style={{ flex: 1 }} disabled={busy}
              onClick={async () => { setBusy(true); try { const to = await restoreItem(item); onChanged(`Restored to ${to}`); onClose(); } catch (e: any) { onChanged(e?.message || "Couldn't save it."); } setBusy(false); }}>Restore</button>
          </div>
        )}
        {item.status === "to_check" && (
          <div className={s.foot}>
            <button className={s.btn} disabled={busy || !!waiting} title={waiting ?? undefined} onClick={() => check({ out: "damaged", refund: null }, "Marked damaged")}>Damaged</button>
            <button className={s.btn} disabled={busy || !!waiting} title={waiting ?? undefined} onClick={() => setPop("kept")}>Kept</button>
            <button className={s.btnw} disabled={busy || !!waiting} title={waiting ?? undefined} onClick={() => setPop("ready")}>Ready</button>
          </div>
        )}
      </aside>
      {pop === "ready" && <ReadyDialog item={item} busy={busy} onClose={() => setPop(null)}
        onSave={(n) => check({ out: "ready", needs: n }, n.steam || n.repair || n.measure ? "Ready. Moved to Prep" : "Ready. Moved to Photos")} />}
      {pop === "kept" && <KeptDialog item={item} busy={busy} onClose={() => setPop(null)}
        onPick={async (by) => {
          // Kept: save it, then email the invoice (a PDF) to whoever kept it.
          if (!batch || busy) return;
          setBusy(true);
          try {
            const cost = landedCosts(batch, data.items, data.settings.floorMarkup).get(item.id)?.item_cost ?? 0;
            await checkItems(batch, new Map([[item.id, { out: "kept", by }]]));
            setPop(null);
            try { await sendInvoice(item.id); setSent({ cost, to: by }); onChanged(); }
            catch (e: any) { onChanged(`Kept by ${by}. Invoice not sent: ${e?.message}`); }
          } catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
          finally { setBusy(false); }
        }} />}
      {removing && <RemoveDialog item={item} busy={busy} onClose={() => setRemoving(false)}
        onSave={async (how, why, by) => {
          setBusy(true);
          try {
            await removeItem(item, how, why, by);
            setRemoving(false);
            if (how === "kept") {
              try { await sendInvoice(item.id); setSent({ cost: item.item_cost ?? 0, to: by! }); onChanged(); }
              catch (e: any) { onChanged(`Kept by ${by}. Invoice not sent: ${e?.message}`); }
            } else { onChanged(how === "deleted" ? "Deleted. It’s in the bin" : "Given away. It’s in the bin"); onClose(); }
          } catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
          finally { setBusy(false); }
        }} />}
      {sitePop && <UploadSiteDialog key={sitePop} item={item} name={data.platforms.find((p) => p.id === sitePop)?.name ?? ""} site={sites[sitePop] ?? null} priced={(num(up.listed) ?? 0) > 0} onClose={() => setSitePop(null)}
        onSave={async (v) => {
          // Marked uploaded with the price in: the item goes Live there and on every other site marked, drafts too (Eryk, 22 Dec).
          if (v?.st === "up" && (num(up.listed) ?? 0) > 0) {
            setSitePop(null); await uploaded({ [sitePop]: v }); return;
          }
          await saveUploadSite(item, sitePop, v); savePrices(); setSitePop(null);
          onChanged(v?.st === "up" ? "Marked uploaded. Add the listed price to finish" : undefined); }} />}
      {editing && <EditDialog item={item} data={data} field={editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); onChanged("Saved"); }} />}
      {selling && <SaleDialog item={item} data={data} onClose={() => setSelling(false)} onSaved={(m) => { setSelling(false); onChanged(m); }} />}
      {refunding && item.order_ref && <OrderRefundedDialog order={item.order_ref} data={data} onClose={() => setRefunding(false)} onSaved={(m) => { setRefunding(false); onChanged(m); }} />}
      {shipPop && <ShippingDialog item={item} data={data} onClose={() => setShipPop(false)} onSaved={(m) => { setShipPop(false); onChanged(m); }} />}
      {stagePop && <StageDialog item={item} stage={stagePop} onClose={() => setStagePop(null)} onSaved={(m) => { setStagePop(null); onChanged(m); }} />}
      {pillPop && <PillDialog item={item} data={data} platformId={pillPop} onClose={() => setPillPop(null)} onSaved={(m, keepOpen) => { if (!keepOpen) setPillPop(null); onChanged(m); }} />}
      {sent && <Confirmation label="Invoice sent" value={gbp(sent.cost)} line={`Emailed to ${sent.to}`} onClose={() => setSent(null)} />}
    </div>,
    document.body,
  );
}

/** The item at the top of a small pop-up (mockup itemHead). */
function ItemHead({ item }: { item: StockItem }) {
  return <div className={s.mitem}><span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span><span className={s.mname}>{item.name}</span></div>;
}

/** Ready (mockup 'ready'): what it needs, then Save. */
function ReadyDialog({ item, busy, onClose, onSave }: { item: StockItem; busy: boolean; onClose: () => void; onSave: (n: Needs) => void }) {
  const [n, setN] = useState<Needs>({ steam: item.needs_steam, repair: item.needs_repair, measure: true }); // Measure ticked by default (Eryk, 26 Nov)
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Ready">
        <ModalHead title="Ready" onClose={onClose} />
        <ItemHead item={item} />
        <NeedTicks value={n} onChange={setN} />
        <button className={s.btnw} disabled={busy} onClick={() => onSave(n)}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** Kept (mockup 'kept'): who kept it. */
/** Remove from stock (mockup v56): Deleted, Given away or Kept (Eryk or Alex: the invoice goes to them), and an optional Why. */
function RemoveDialog({ item, busy, onClose, onSave }: { item: StockItem; busy: boolean; onClose: () => void; onSave: (how: "deleted" | "given_away" | "kept", why: string, by?: "Eryk" | "Alex") => void }) {
  const [how, setHow] = useState<"deleted" | "given_away" | "kept" | null>(null);
  const [by, setBy] = useState<"Eryk" | "Alex" | null>(null);
  const [why, setWhy] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const ok = !!how && (how !== "kept" || !!by);
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Remove from stock">
        <ModalHead title="Remove from stock" onClose={onClose} />
        <ItemHead item={item} />
        <div className={s.cbrow} role="radiogroup" aria-label="Reason">
          {([["deleted", "Deleted"], ["given_away", "Given away"], ["kept", "Kept"]] as const).map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={how === v} aria-pressed={how === v} className={s.tick} onClick={() => setHow(v)}>{t}<span className={s.box} /></button>
          ))}
        </div>
        {how === "kept" && (
          // who kept it gets the invoice (Eryk, 7 Dec); the same picker as the check
          <div className={cx(s.jobs, s.jobsSm)} role="radiogroup" aria-label="Kept by">
            {(["Eryk", "Alex"] as const).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={by === w} aria-pressed={by === w} className={s.tick} onClick={() => setBy(w)}>{w}<span className={s.box} /></button>
            ))}
          </div>
        )}
        <label className={s.fi}><span>Reason</span><input className={s.inp} aria-label="Reason" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
        <button className={s.btnw} disabled={!ok || busy} onClick={() => onSave(how!, why, by ?? undefined)}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

function KeptDialog({ item, busy, onClose, onPick }: { item: StockItem; busy: boolean; onClose: () => void; onPick: (by: "Eryk" | "Alex") => void }) {
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Kept by">
        <ModalHead title="Kept by" onClose={onClose} />
        <ItemHead item={item} />
        <div className={s.mf}>
          {(["Eryk", "Alex"] as const).map((w) => <button key={w} className={s.btn} disabled={busy} onClick={() => onPick(w)}>{w}</button>)}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A dropdown in the app's style (mockup dd): the list floats above everything, under its button. */
function Dropdown({ label, value, options, onPick }: { label: string; value: string | null; options: { v: string; t: string }[]; onPick: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!(e.target as Element).closest?.("[data-ddm]") && !btn.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("scroll", close, true); };
  }, [open]);
  const toggle = () => {
    if (open) return setOpen(false);
    const r = btn.current!.getBoundingClientRect();
    const h = Math.min(260, options.length * 38 + 8);
    const up = r.bottom + 6 + h > window.innerHeight - 8;
    setPos({ top: up ? r.top - 6 - h : r.bottom + 6, left: r.left, width: r.width });
    setOpen(true);
  };
  const shown = options.find((o) => o.v === value)?.t;
  return (
    <div className={s.dd}>
      <button type="button" ref={btn} className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={toggle}>
        <span className={shown ? "" : s.ddph}>{shown ?? label}</span><ChevronDown className="w-[14px] h-[14px]" />
      </button>
      {open && pos && createPortal(
        <div className={s.root} style={{ display: "contents" }}>
          <div className={s.ddm} data-ddm role="listbox" aria-label={label} style={pos}>
            {options.map((o) => (
              <button key={o.v} type="button" role="option" aria-selected={o.v === value} onClick={() => { onPick(o.v); setOpen(false); }}>
                <span>{o.t}</span>{o.v === value && <Check className="w-[14px] h-[14px]" />}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Upload: one site's pop-up from its pill (mockup v105). Drafted or Uploaded (tap again to clear); the link once uploaded. */
function UploadSiteDialog({ item, name, site, priced, onClose, onSave }: { item: StockItem; name: string; site: UploadSite | null; priced: boolean; onClose: () => void; onSave: (v: UploadSite | null) => Promise<void> }) {
  const [st, setSt] = useState<"" | "draft" | "up">(site?.st ?? ""), [link, setLink] = useState(site?.link ?? ""), [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const go = async () => {
    if (saving) return; setSaving(true); setError(null);
    try { await onSave(st ? { st, ...(st === "up" ? { link: cleanLink(link) ?? null } : {}) } : null); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={name}>
        <ModalHead title={name} onClose={onClose} />
        <div className={s.mitem}><span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span><span className={s.mname}>{item.name}</span></div>
        <div className={s.cbrow} role="radiogroup" aria-label={name}>
          {([["draft", "Drafted"], ["up", "Uploaded"]] as const).map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={st === v} aria-pressed={st === v} className={s.tick} disabled={v === "up" && !priced && st !== "up"} title={v === "up" && !priced ? "Set the listed price first" : undefined} onClick={() => setSt(st === v ? "" : v)}>{t}<span className={s.box} /></button>
          ))}
        </div>
        {st === "up" && <label className={s.fi}><span>Link</span><input className={s.inp} placeholder="Paste the listing link" aria-label={`${name} link`} value={link} onChange={(e) => setLink(e.target.value)} /></label>}
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={go}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

const JOBS: { key: Job; label: string; Icon: typeof Wind }[] = [
  { key: "steam", label: "Steam", Icon: Wind },
  { key: "repair", label: "Alter", Icon: Scissors },
  { key: "measure", label: "Measure", Icon: Ruler },
];

/** Prep: a faint pencil to add or remove Steam / Alter; Measure always stays (Eryk, 14 Dec; mockup v91–92). */
function StepMenu({ item, onChanged }: { item: StockItem; onChanged: (msg?: string) => void }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const opts = JOBS.filter((j) => j.key !== "measure") as { key: "steam" | "repair"; label: string }[];
  const has = (k: "steam" | "repair") => (k === "steam" ? item.needs_steam : item.needs_repair);
  const add = opts.filter((j) => !has(j.key)), rm = opts.filter((j) => has(j.key));
  const go = async (k: "steam" | "repair", on: boolean, label: string) => {
    setOpen(false);
    try { const moved = await setNeed(item, k, on); onChanged(moved ? "Prep done. Moved to Photos" : `${label} ${on ? "added" : "removed"}`); }
    catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
  };
  return (
    <span className={s.owrap} ref={ref}>
      <button type="button" className={s.addj} onClick={() => setOpen((o) => !o)} aria-label="Change steps" title="Add or remove a step" aria-expanded={open}><Pencil className="w-3 h-3" /></button>
      {open && <span className={s.omenu} role="menu" style={{ left: 0, right: "auto" }}>
        {add.length > 0 && <><span className={s.oml}>Add</span>{add.map((j) => <button key={j.key} role="menuitem" onClick={() => go(j.key, true, j.label)}>{j.label}</button>)}</>}
        {add.length > 0 && rm.length > 0 && <span className={s.omd} />}
        {rm.length > 0 && <><span className={s.oml}>Remove</span>{rm.map((j) => <button key={j.key} role="menuitem" onClick={() => go(j.key, false, j.label)}>{j.label}</button>)}</>}
      </span>}
    </span>
  );
}

/** Prep (mockup actionFor 'Prep'): tick each job when it's done, and the measuring form under them. */
function PrepForm({ item, data, notes, setNotes, saveNotes, onChanged }: {
  item: StockItem; data: StockData; notes: string; setNotes: (v: string) => void; saveNotes: () => void; onChanged: (msg?: string) => void;
}) {
  const [size, setSize] = useState(item.size ?? "");
  const [meas, setMeas] = useState<Record<string, string>>(item.measurements ?? {});
  useEffect(() => { setSize(item.size ?? ""); setMeas(item.measurements ?? {}); }, [item.id, item.size, item.measurements]);
  const cat = data.categories.find((c) => c.id === item.category_id);
  const fits = cat?.measurements ?? [];
  const done: Record<Job, boolean> = { steam: item.steam_done, repair: item.repair_done, measure: item.measure_done };
  const need: Record<Job, boolean> = { steam: item.needs_steam, repair: item.needs_repair, measure: item.needs_measure };
  const save = (patch: Parameters<typeof updateItem>[1]) => updateItem(item.id, patch).then(() => onChanged()).catch((e) => onChanged(e?.message || "Couldn't save it."));

  return (
    <div className={s.ov} style={{ gap: 14 }}>
      <span className={s.lbl}>Stage</span>
      <div className={s.jobs}>
        {/* Only the jobs ticked at the check are shown (Eryk, 25 Nov). */}
        {JOBS.filter(({ key }) => need[key]).map(({ key, label, Icon }) => (
          <button key={key} type="button" className={s.tick} aria-pressed={done[key]} aria-label={`${label}${done[key] ? " done" : ""}`} title={label}
            onClick={async () => {
              try { const moved = await setJobDone(item, key, !done[key]); onChanged(moved ? "Prep done. Moved to Photos" : undefined); }
              catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
            }}>
            <Icon className="w-[18px] h-[18px]" strokeWidth={2} /><span className={s.box} />
          </button>
        ))}
        <StepMenu item={item} onChanged={onChanged} />
      </div>
      <div className={s.mform}>
        <div className={s.g2}>
          <Dropdown label="Category" value={item.category_id} options={data.categories.filter((c) => c.active || c.id === item.category_id).map((c) => ({ v: c.id, t: c.name }))}
            onPick={(v) => save({ category_id: v })} />
          <label className={s.fi}><span>Size</span><input className={s.inp} aria-label="Size" value={size} onChange={(e) => setSize(e.target.value)}
            onBlur={() => { if (size !== (item.size ?? "")) save({ size: size.trim() || null }); }} /></label>
        </div>
        <Dropdown label="Condition" value={item.condition} options={data.settings.conditions.map((c) => ({ v: c, t: c }))} onPick={(v) => save({ condition: v })} />
        {fits.length > 0 && (
          <div className={s.g2}>
            {fits.map((m) => (
              <label key={m} className={s.fi}><span>{m} (in)</span>
                <input className={s.inp} inputMode="decimal" aria-label={`${m} in inches`} value={meas[m] ?? ""}
                  onChange={(e) => setMeas((p) => ({ ...p, [m]: e.target.value }))}
                  onBlur={() => {
                    const next = Object.fromEntries(Object.entries(meas).filter(([, v]) => v.trim() !== ""));
                    if (JSON.stringify(next) !== JSON.stringify(item.measurements ?? {})) save({ measurements: next });
                  }} />
              </label>
            ))}
          </div>
        )}
        <textarea className={s.inp} rows={5} placeholder="Notes" aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} />
      </div>
    </div>
  );
}

type EditField = "name" | "category_id" | "brand" | "bought_on" | "size" | "paid" | "non_gbp_fee" | "purchase_fee" | "item_cost" | "fees" | "shipping";
const EDIT_LABEL: Record<EditField, string> = {
  name: "Name", category_id: "Category", brand: "Brand", bought_on: "Bought on", size: "Size",
  paid: "Paid", non_gbp_fee: "Non-GBP fee", purchase_fee: "Purchase fee", item_cost: "Item cost", fees: "Fees", shipping: "Shipping",
};
const MONEY: EditField[] = ["paid", "non_gbp_fee", "purchase_fee", "item_cost", "fees", "shipping"];
const SALE: EditField[] = ["fees", "shipping"]; // saved on the sale, not the item (Eryk, 27 Dec)

/** Change one detail (mockup v124): the item, one field filled with its current value, Save. */
function EditDialog({ item, data, field, onClose, onSaved }: {
  item: StockItem; data: StockData; field: EditField; onClose: () => void; onSaved: () => void;
}) {
  const money = MONEY.includes(field), sale = SALE.includes(field) ? data.sales.find((x) => x.item_id === item.id) : undefined;
  const cur = sale ? sale[field as "fees" | "shipping"] : SALE.includes(field) ? null : (item as any)[field];
  const start = field === "category_id" ? (item.category_id ?? "") : money ? (cur != null ? Number(cur).toFixed(2) : "") : (((item as any)[field] as string | null) ?? "");
  const [v, setV] = useState<string>(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = field === "bought_on" && !["imported", "wholesale"].includes(item.source) ? "Sourced from" : EDIT_LABEL[field];
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  useEffect(() => {
    // Esc closes only this pop-up, not the item panel behind it.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const save = async () => {
    if (saving) return;
    let value: string | number | null = v.trim();
    if (money) { const n = parseFloat(v.replace(/[£,\s]/g, "")); if (!Number.isFinite(n)) return setError("Type an amount, e.g. 6.98"); value = n; }
    else if (!value) { if (field === "name") return setError("It needs a name"); value = null; }
    setSaving(true);
    setError(null);
    try {
      if (sale) await saveSaleCost(sale.id, field as "fees" | "shipping", value as number);
      else await updateItem(item.id, { [field]: value } as Parameters<typeof updateItem>[1]);
      onSaved(); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={`Change ${label.toLowerCase()}`}>
        <ModalHead title={`Change ${label.toLowerCase()}`} onClose={onClose} />
        {field === "category_id" ? (
          <Dropdown label="Category" value={v || null} options={data.categories.filter((c) => c.active || c.id === item.category_id).map((c) => ({ v: c.id, t: c.name }))} onPick={setV} />
        ) : (
          <label className={s.fi}><span>{label}{money ? " £" : ""}</span>
            <input ref={ref} className={s.inp} value={v} inputMode={money ? "decimal" : undefined} aria-label={label}
              onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
          </label>
        )}
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** The item's photos, read from its folder in OS Photos (once the folder has been allowed). */
/** Puts the cursor at the end of the item's name (the Details pencil next to Name). */
function focusName() {
  const el = document.getElementById("item-name");
  if (!el) return;
  el.focus();
  const sel = window.getSelection();
  sel?.selectAllChildren(el);
  sel?.collapseToEnd();
}

/** The item's name: click into it and type (Eryk, 15 Dec; no pop-up). Enter or clicking away saves; Esc puts it back. */
function NameEdit({ item, onChanged }: { item: StockItem; onChanged: (msg?: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null), cancel = useRef(false);
  useEffect(() => { if (ref.current && document.activeElement !== ref.current) ref.current.textContent = item.name; }, [item.id, item.name]);
  const done = async () => {
    const el = ref.current;
    if (!el) return;
    const v = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (cancel.current || !v || v === item.name) { cancel.current = false; el.textContent = item.name; return; }
    try { await updateItem(item.id, { name: v }); onChanged("Name saved"); }
    catch (e: any) { el.textContent = item.name; onChanged(e?.message || "Couldn't save the name"); }
  };
  return (
    <span ref={ref} id="item-name" className={s.pnin} contentEditable="plaintext-only" suppressContentEditableWarning spellCheck={false}
      role="textbox" aria-label="Name" onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); ref.current?.blur(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel.current = true; ref.current?.blur(); }
      }} />
  );
}

function PhotosTab({ item, pickable, onChanged }: { item: StockItem; pickable?: boolean; onChanged?: (msg?: string) => void }) {
  const folder = item.sku || item.code; // OS Photos/<sku> once Generate gives one (Eryk, 15 Dec)
  // The AI ticks as clicked, shown straight away while they save (Eryk, 15 Dec: ticks lagged and jumped).
  const [picked, setPicked] = useState<string[] | null>(null);
  useEffect(() => setPicked(null), [item.id]);
  const [photos, setPhotos] = useState<{ name: string; url: string }[] | null>(null);
  // Not allowed yet this browser session: say so, with the button to allow it (Eryk, 13 Dec: it looked like "No photos").
  const [ask, setAsk] = useState<FolderState | null>(null), [asking, setAsking] = useState(false), [reload, setReload] = useState(0), [err, setErr] = useState("");
  useEffect(() => {
    let alive = true, urls: string[] = [];
    photoFolder().then(async (f) => {
      if (f.state !== "ok") { if (alive) { setAsk(f); setPhotos([]); } return; }
      const list = await itemPhotos(f.dir, item);
      urls = list.map((p) => p.url);
      if (alive) { setAsk(null); setPhotos(list); } else urls.forEach(URL.revokeObjectURL);
    }).catch((e) => { if (alive) { setErr(`${e?.name ?? "Error"}: ${e?.message ?? e}`); setPhotos([]); } });
    return () => { alive = false; urls.forEach(URL.revokeObjectURL); };
  }, [folder, item.status, reload]);
  if (photos === null) return null;
  if (ask) return (
    <div className={s.empty2}>
      <span className={s.eic}><Camera className="w-[22px] h-[22px]" /></span>
      <span className={s.et}>Photos folder not allowed</span>
      <span className={s.sub}>Arc needs your OK to show the photos from OS Photos.</span>
      <button className={s.btn} onClick={() => setAsking(true)}>Allow access</button>
      {asking && <PhotoFolderDialog folder={ask} onClose={() => setAsking(false)} onReady={() => { setAsking(false); setReload((n) => n + 1); }} />}
    </div>
  );
  // The real reason the photos couldn't be read (Eryk, 13 Dec: "No photos yet" while they were there).
  if (err) return (
    <div className={s.empty2}>
      <span className={s.eic}><Camera className="w-[22px] h-[22px]" /></span>
      <span className={s.et}>Couldn't read the photos</span>
      <span className={s.sub}>{err}</span>
      <button className={s.btn} onClick={() => { setErr(""); setReload((n) => n + 1); }}>Try again</button>
    </div>
  );
  if (!photos.length) return (
    <div className={s.empty2}>
      <span className={s.eic}><Camera className="w-[22px] h-[22px]" /></span>
      <span className={s.et}>No photos yet</span>
      <span className={s.sub}>Drop them into OS Photos, then sort them in the photo inbox.</span>
    </div>
  );
  // Generate: tick the photos that go to the AI (the first three until changed; never fewer than one).
  if (pickable) {
    const names = photos.map((p) => p.name), on = new Set(picked ?? aiPhotoNames(item, names));
    const toggle = (n: string) => {
      if (on.has(n) && on.size === 1) return; // at least one photo stays ticked (Eryk, 15 Dec)
      const next = new Set(on); next.has(n) ? next.delete(n) : next.add(n);
      const list = names.filter((x) => next.has(x));
      setPicked(list);
      setAiPhotos(item.id, list).then(() => onChanged?.(), () => { setPicked(null); onChanged?.("Couldn't save the tick"); });
    };
    return (
      <div className={s.ov} style={{ gap: 12 }}>
        <div className={s.lrow}><span className={s.lbl}>For the AI · {on.size} of {photos.length} ticked</span></div>
        <div className={s.pgrid}>
          {photos.map((p) => (
            <button key={p.name} className={cx(s.pimg, s.pick, on.has(p.name) && s.pk)} aria-pressed={on.has(p.name)} aria-label={`Use ${p.name} for the AI`} onClick={() => toggle(p.name)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="" /><span className={s.box} />
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={s.ov} style={{ gap: 12 }}>
      <div className={s.lrow}><span className={s.lbl}>Photos · {photos.length}</span></div>
      <div className={s.pgrid}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photos.map((p) => <span key={p.name} className={s.pimg} title={p.name}><img src={p.url} alt="" /></span>)}
      </div>
    </div>
  );
}

/** Location (Eryk's sketch, 26 Nov): who has the piece. Blue Eryk, pink Alex; the other is grey, like a platform it isn't listed on. One tap changes it. */
function Location({ item, onChanged }: { item: StockItem; onChanged: (msg?: string) => void }) {
  const [at, setAt] = useState(item.location);
  useEffect(() => setAt(item.location), [item.location]);
  const pick = async (w: "Eryk" | "Alex") => {
    if (w === at) return;
    const was = at;
    setAt(w);
    try { await updateItem(item.id, { location: w }); onChanged(); }
    catch { setAt(was); onChanged("Couldn't change the location"); }
  };
  return (
    <div className={s.kvg}>
      <div className={s.loch}>
        <span className={s.lbl}>Location</span>
        <span className={s.locp} role="radiogroup" aria-label="Location">
          {(["Eryk", "Alex"] as const).map((w) => (
            <button key={w} role="radio" aria-checked={at === w} className={cx(s.lpill, at === w && s[w])} onClick={() => pick(w)}>{w}</button>
          ))}
        </span>
      </div>
    </div>
  );
}

/** Warehouse shipping (Alex, 3 Dec): the bill for this item, or its whole bundle (split between the pieces). */
function ShippingDialog({ item, data, onClose, onSaved }: { item: StockItem; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const [v, setV] = useState("");
  const [by, setBy] = useState<"card" | "wallet">("card");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const yen = Math.round(parseFloat(v.replace(/[¥,\s]/g, "")));
  const save = async () => {
    if (!(yen >= 0) || saving) return;
    setSaving(true); setError(null);
    try {
      if (yen === 0) { await addShipping(item, 0); onSaved("No warehouse shipping"); }
      else if (by === "wallet") {
        const w = walletPay(data, yen);
        if ("short" in w) { setError(w.short); setSaving(false); return; }
        await addShipping(item, yen, { kind: "wallet", rate: w.rate }); onSaved("Shipping paid from the wallet");
      } else { await addShipping(item, yen); onSaved("Shipping added. Confirm it when the bank shows it"); }
    }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Warehouse shipping">
        <ModalHead title="Warehouse shipping" onClose={onClose} />
        <div className={s.mitem}><span className={s.mname}>{item.name}</span></div>
        {item.pieces > 1 && <span className={s.sub}>Bundle · split between its {item.pieces} pieces</span>}
        <label className={s.fi}><span>Shipping ¥</span><input className={s.inp} inputMode="numeric" aria-label="Shipping in yen" value={v} onChange={(e) => setV(e.target.value)} autoFocus /></label>
        <PaidByPick value={by} onChange={setBy} data={data} />
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={!(yen >= 0) || saving} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** Open ↗ (mockup): the item's listing links; one opens straight away, several give a menu. Closes on any outside click. */
function OpenLinks({ item, data }: { item: StockItem; data: StockData }) {
  const links = data.up.filter((u) => u.item_id === item.id && u.link).map((u) => ({ id: u.platform_id, name: data.platforms.find((p) => p.id === u.platform_id)?.name ?? "Listing", link: u.link! }));
  const [open, setOpen] = useState(false), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", k); return () => document.removeEventListener("mousedown", k);
  }, [open]);
  if (!links.length) return null;
  if (links.length === 1) return <a className={s.openlk} href={links[0].link} target="_blank" rel="noopener noreferrer">Open<ArrowUpRight className={s.oarr} /></a>;
  return (
    <span ref={ref} className={s.owrap} style={{ marginLeft: 10 }}>
      <button type="button" className={s.openlk} style={{ marginLeft: 0 }} aria-expanded={open} onClick={() => setOpen(!open)}>Open<ArrowUpRight className={s.oarr} /></button>
      {open && <span className={s.omenu} style={{ left: 0, right: "auto" }} role="menu">{links.map((l) => (
        <a key={l.id} role="menuitem" className={s.omi} href={l.link} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>{l.name}</a>
      ))}</span>}
    </span>
  );
}
