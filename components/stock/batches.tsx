"use client";

// Batches on the Orders filter, the batch panel, and the Ship pop-up (mockup: batches(), batchSlide(), modal 'ship').
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Calendar, Ship, Package, PackageX, Undo2, Wind, Scissors, Ruler, MoreHorizontal, CreditCard, Wallet, Pencil } from "lucide-react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { StockBatch, StockData, StockItem, StockPayment, batchTotals, batchSince, trackingUrl, shipBatch, arriveBatch, checkItems, costsWaiting, CheckOutcome, Needs, gbp, sendInvoice,
  batchReturn, paymentSummary, confirmPayment, refundOrder, itemShare, pieceYen, sourceOf, applyCheckoutFees, claimOpen, markLost, turnedUp, saveLostRefund, fleekFull, refundFleek, batchArchived, addBatchItem, saveOrderNo } from "@/lib/stock";
import { BatchTag, BatchChip, StatusChip, PiecePill, ModalHead, cx, dateLabel } from "./ui";
import { DatePicker } from "@/components/ui/date-picker";
import s from "./stock.module.css";

const ACTIVE: StockBatch["status"][] = ["pending", "collecting", "shipped", "arrived"];

/** The one thing to do next with a batch (mockup bAct): Ship, then Arrived, then Check. */
export const batchAction = (b: StockBatch) => claimOpen(b) ? "Refund" :
  b.status === "collecting" || b.status === "pending" ? "Ship" : b.status === "shipped" ? "Arrived" : b.status === "arrived" ? "Check" : null;

/** Check stays greyed out until every cost it needs is in; hover says what's missing. */
const held = (b: StockBatch, data: StockData) => {
  const why = batchAction(b) === "Check" ? costsWaiting(b, data) : null;
  return { disabled: !!why, title: why ?? undefined };
};

export function BatchList({ data, onOpen, onAction }: {
  data: StockData;
  onOpen: (b: StockBatch) => void;
  onAction: (b: StockBatch) => void;
}) {
  const today = new Date();
  const row = (b: StockBatch) => {
    const t = batchTotals(b, data);
    return (
      <div key={b.id} className={cx(s.brow2, s.click)} role="button" tabIndex={0} aria-label={`${b.proxy} ${b.number}`}
        onClick={() => onOpen(b)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(b); }}>
        <span><BatchTag batch={b} data={data} /></span>
        <BatchChip status={b.status} />
        <span className={s.sub}>{t.count}</span>
        <span className={s.pr}>{t.est ? <span className={s.est}>~{gbp(t.total)}</span> : gbp(t.total)}</span>
        <span className={s.sub}>{differenceInCalendarDays(today, parseISO(batchSince(b)))}d</span>
        {batchAction(b)
          ? <button className={s.btn} {...held(b, data)} onClick={(e) => { e.stopPropagation(); onAction(b); }}>{batchAction(b)}</button>
          : <span><ReturnPill batch={b} data={data} short /></span>}
      </div>
    );
  };
  const section = (label: string, bs: StockBatch[], last?: string) => bs.length ? (
    <div className={s.bsec}>
      <span className={s.lbl}>{label}</span>
      <div className={s.list}>
        <div className={cx(s.brow2, s.bh)}>
          <span className={s.lbl}>Batch</span><span className={s.lbl}>Status</span><span className={s.lbl}>Items</span>
          <span className={s.lbl}>Total</span><span className={s.lbl}>Since</span>{last ? <span className={s.lbl}>{last}</span> : <span />}
        </div>
        {bs.map(row)}
      </div>
    </div>
  ) : null;
  const newestFirst = [...data.batches].sort((a, b) => b.number - a.number);
  return (
    <>
      {/* a lost batch stays here until its claim is closed */}
      {section("Batches", newestFirst.filter((b) => ACTIVE.includes(b.status) || claimOpen(b)))}
      {section("Previous", newestFirst.filter((b) => !ACTIVE.includes(b.status) && !claimOpen(b) && !batchArchived(b, data)), "Return")}
    </>
  );
}

/**
 * A checked batch's return (Eryk, 29 Nov): grey "£45 return" while it's paying itself back, green "+£100 profit"
 * once it has. In the Previous list the column is RETURN, so the pill shows just the amount.
 */
export function ReturnPill({ batch, data, short }: { batch: StockBatch; data: StockData; short?: boolean }) {
  if (batch.status !== "checked") return null;
  const r = batchReturn(batch, data);
  return r.profit >= 0
    ? <span className={cx(s.chip, s.ok)}>+{gbp(r.profit)}{short ? "" : " profit"}</span>
    : <span className={s.chip} style={{ "--c": "#8a8f98" } as React.CSSProperties}>{gbp(r.back)}{short ? "" : " return"}</span>;
}

export function BatchPanel({ batch, data, onClose, onOpenItem, onAction, onChanged }: {
  batch: StockBatch;
  data: StockData;
  onClose: () => void;
  onOpenItem: (id: string) => void;
  onAction: (b: StockBatch) => void;
  /** Something was saved: refresh and show the message. */
  onChanged: (msg: string) => void;
}) {
  const t = batchTotals(batch, data);
  const its = data.items.filter((i) => i.batch_id === batch.id).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const shipped = !["collecting", "pending"].includes(batch.status);
  const row = (k: string, v: React.ReactNode) => <div className={s.kvr}><span>{k}</span><span>{v}</span></div>;
  const E = (v: number) => (t.est ? <span className={s.est}>~{gbp(v)}</span> : gbp(v)); // estimates: ~ and grey
  const payments = data.payments.filter((p) => p.batch_id === batch.id);
  const openOrders = its.filter((i) => i.status === "paid" && i.order_ref);
  const [menu, setMenu] = useState(false);
  const [confirming, setConfirming] = useState<StockPayment | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [ckOpen, setCkOpen] = useState(false);
  const fleek = batch.status === "pending" && sourceOf(batch, data)?.kind === "wholesale";
  // Lost / Turned up (mockup v57–58): Mark as lost on a Pending or Shipped batch; Turned up on a lost one.
  const [losing, setLosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const canLose = batch.status === "pending" || batch.status === "shipped";
  const lost = batch.status === "lost";
  const imported = sourceOf(batch, data).kind === "imported";
  // Fleek ⋯ → Order refunded (mockup v59–60): £ back to the card
  const [fRefund, setFRefund] = useState(false);
  const canRefund = !imported && !["lost", "refunded"].includes(batch.status);
  // Free extras and the order no. (Eryk, 14 Dec; mockup v88–92)
  const canFree = batch.status === "arrived" || batch.status === "checked";
  const [freeOpen, setFreeOpen] = useState(false), [ordOpen, setOrdOpen] = useState(false);
  const paidIts = its.filter((i) => !i.free && (i.status !== "refunded" || !imported)), freeN = its.length - its.filter((i) => !i.free).length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !confirming && !refunding && !ckOpen && !losing && !fRefund && !freeOpen && !ordOpen) { if (menu) setMenu(false); else onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, menu, confirming, refunding, ckOpen, losing, fRefund, freeOpen, ordOpen]);

  return createPortal(
    <div className={s.root}>
      <div className={s.pscrim} onClick={onClose} />
      <aside className={s.slide} role="dialog" aria-modal="true" aria-label={`${batch.proxy} ${batch.number}`}>
        <div className={s.shead}>
          <div className={s.idrow}>
            <span className={s.mono}>{batch.proxy}</span><span style={{ flex: 1 }} />
            {/* rare actions live in the ⋯ menu, never as big buttons (Eryk, 23 Nov) */}
            {(fleek || canLose || lost || canRefund || canFree) && (
              <span className={s.owrap}>
                <button className={cx(s.x, menu && s.xon)} onClick={() => setMenu((m) => !m)} aria-label="More" aria-haspopup="menu" aria-expanded={menu}><MoreHorizontal className="w-[18px] h-[18px]" /></button>
                {menu && <span className={s.omenu} role="menu">
                  {canFree && <button role="menuitem" onClick={() => { setMenu(false); setFreeOpen(true); }}>Add item</button>}
                  {canRefund && <button role="menuitem" onClick={() => { setMenu(false); setFRefund(true); }}>Order refunded</button>}
                  {fleek && <button role="menuitem" onClick={() => { setMenu(false); setCkOpen(true); }}>Checkout fees</button>}
                  {canLose && <button role="menuitem" onClick={() => { setMenu(false); setLosing(true); }}>Mark as lost</button>}
                  {lost && <button role="menuitem" disabled={busy} onClick={async () => {
                    setMenu(false); setBusy(true);
                    try { await turnedUp(batch); onChanged(`${batch.proxy} ${batch.number} back in transit`); } catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
                    setBusy(false);
                  }}>Turned up</button>}
                </span>}
              </span>
            )}
            {batch.status === "collecting" && openOrders.length > 0 && (
              <span className={s.owrap}>
                <button className={cx(s.x, menu && s.xon)} onClick={() => setMenu((m) => !m)} aria-label="More" aria-haspopup="menu" aria-expanded={menu}><MoreHorizontal className="w-[18px] h-[18px]" /></button>
                {menu && <span className={s.omenu} role="menu"><button role="menuitem" onClick={() => { setMenu(false); setRefunding(true); }}>Order refunded</button></span>}
              </span>
            )}
            <button className={s.x} onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className={s.sbody}>
          <div className={s.ptop}><span className={s.pname}>{batch.proxy} {batch.number}</span>
            <span className={s.ptopr}><ReturnPill batch={batch} data={data} /><span className={s.hl}><b className={t.est ? s.est : undefined}>{t.est ? "~" : ""}{gbp(t.total)}</b> total</span></span></div>
          <div className={s.liverow}><BatchChip status={batch.status} />{claimOpen(batch) && <span className={cx(s.chip, s.warn)}>Claim open</span>}</div>
          <div className={s.ov} style={{ gap: 14 }}>
            <div className={s.irow}><Calendar className="w-4 h-4" /><span>Started {dateLabel(batch.started_on)}</span></div>
            {batch.shipped_on && <div className={s.irow}><Ship className="w-4 h-4" /><span>Shipped {dateLabel(batch.shipped_on)}</span></div>}
            {batch.arrived_on && <div className={s.irow}><Package className="w-4 h-4" /><span>Arrived {dateLabel(batch.arrived_on)}</span></div>}
            {lost && batch.lost_on && <div className={s.irow}><PackageX className="w-4 h-4" /><span>Lost {dateLabel(batch.lost_on)}</span></div>}
          </div>
          {/* Payments above Costs (Eryk, 27 Nov): a card payment waiting for its bank lines gets Confirm, like a batch row's action. */}
          {payments.length > 0 && (
            <div className={s.kvg}>
              <span className={s.lbl}>Payments · {payments.length}</span>
              {payments.map((p) => {
                const x = paymentSummary(p, data);
                return (
                  <div key={p.id} className={s.bitem} style={{ cursor: "default" }}>
                    <span className={s.mono}>{dateLabel(p.paid_on)}</span>
                    <span className={s.bn}>
                      <span className={s.payic} title={p.kind === "wallet" ? "Paid from the Neokyo wallet" : "Paid by card"}>{p.kind === "wallet" ? <Wallet className="w-[14px] h-[14px]" /> : <CreditCard className="w-[14px] h-[14px]" />}</span>
                      {p.ship_order ? `${x.items[0]?.name ?? "Order"} · shipping` : `${x.orders} order${x.orders === 1 ? "" : "s"}`} <span className={x.waiting ? s.est : undefined} style={{ marginLeft: 6 }}>{x.waiting ? "~" : ""}{gbp(x.total)}</span>
                    </span>
                    {x.waiting ? <button className={cx(s.btn, s.btnrow)} onClick={() => setConfirming(p)}>Confirm</button> : <span className={cx(s.chip, s.ok)}>Confirmed</span>}
                  </div>
                );
              })}
            </div>
          )}
          <div className={s.kvg}>
            <span className={s.lbl}>Order</span>
            <div className={s.kvr}><span>Order no.</span><span className={s.kvv}>
              <button className={s.pen} onClick={() => setOrdOpen(true)} aria-label="Change order no." title="Change"><Pencil className="w-3 h-3" /></button>{batch.order_no || "—"}
            </span></div>
          </div>
          {lost ? (
            // A lost batch (mockup): its total cost, the refund (Claim open until typed), and the loss once it's closed.
            <div className={s.kvg}>
              <span className={s.lbl}>Costs</span>
              {row("Total cost", E(t.total))}
              {row("Refund", claimOpen(batch) ? "Claim open" : imported && batch.lost_refund_yen ? `¥${batch.lost_refund_yen.toLocaleString("en-GB")} to wallet` : gbp(batch.lost_refund_gbp ?? 0))}
              {!claimOpen(batch) && row("Loss", gbp(Math.max(0, t.total - (batch.lost_refund_gbp ?? 0))))}
            </div>
          ) : <div className={s.kvg}>
            <span className={s.lbl}>Costs</span>
            {row("Items", E(t.prices))}
            {/* The bank's lines, never merged (Eryk, 25 Nov). */}
            {row("Non-GBP fees", E(t.nonGbpFees))}
            {row(sourceOf(batch, data)?.kind === "wholesale" ? "Checkout fees" : "Purchase fees", E(t.purchaseFees))}
            {t.whShip > 0 && row("Warehouse shipping", E(t.whShip))}
            {shipped && row("Shipping", gbp(batch.shipping_paid ?? 0))}
            {shipped && row("Shipping non-GBP fee", gbp(batch.shipping_non_gbp_fee ?? 0))}
            {shipped && row("Shipping purchase fee", gbp(batch.shipping_purchase_fee ?? 0))}
            {batch.arrived_on && row("Customs", gbp(batch.customs ?? 0))}
            {batch.arrived_on && row("Other costs", gbp(batch.other_costs ?? 0))}
            {batch.refund_gbp != null && row("Refunded to card", gbp(batch.refund_gbp))}
            {/* What each paid item comes out to; free extras don't share it (Eryk, 14 Dec) */}
            {paidIts.length > 1 && row("Per item", E((t.total + (batch.customs ?? 0) + (batch.other_costs ?? 0)) / paidIts.length))}
          </div>}
          {shipped && (batch.carrier || batch.tracking) && (
            <div className={s.kvg}>
              <span className={s.lbl}>Parcel</span>
              {batch.carrier && row("Courier", batch.carrier)}
              {batch.tracking && row("Tracking", <a href={trackingUrl(batch.tracking)} target="_blank" rel="noreferrer">{batch.tracking} ↗</a>)}
            </div>
          )}
          {its.length > 0 && (
            <div className={s.kvg}>
              <span className={s.lbl}>Items · {its.length - freeN}{freeN ? ` + ${freeN} free` : ""}</span>
              {its.map((i) => (
                <button key={i.id} className={s.bitem} onClick={() => onOpenItem(i.id)}>
                  <span className={s.mono}>{i.code}</span><span className={s.bn}>{i.name}{i.free && <PiecePill item={i} />}</span><StatusChip status={i.status} />
                </button>
              ))}
            </div>
          )}
        </div>
        {batchAction(batch) && (
          <div className={s.foot}><button className={s.btn} {...held(batch, data)} onClick={() => onAction(batch)}>{batchAction(batch)}</button></div>
        )}
      </aside>
      {confirming && <ConfirmPaymentDialog payment={confirming} data={data} onClose={() => setConfirming(null)} onSaved={(msg) => { setConfirming(null); onChanged(msg); }} />}
      {fRefund && <FleekRefundDialog batch={batch} data={data} onClose={() => setFRefund(false)} onSaved={(msg) => { setFRefund(false); onChanged(msg); }} />}
      {losing && <LostDialog batch={batch} data={data} onClose={() => setLosing(false)} onSaved={(msg) => { setLosing(false); onChanged(msg); }} />}
      {ckOpen && <CheckoutFeesDialog batch={batch} data={data} onClose={() => setCkOpen(false)} onSaved={(msg) => { setCkOpen(false); onChanged(msg); }} />}
      {freeOpen && <AddItemDialog initial={its.find((i) => !i.free)?.name ?? its[0]?.name ?? ""} onClose={() => setFreeOpen(false)}
        onSave={async (v, free) => { const code = await addBatchItem(batch, data, v, free); setFreeOpen(false); onChanged(`${code} added${free ? " · Free" : ""}`); }} />}
      {ordOpen && <TextDialog title="Order no." label="Order no." initial={batch.order_no ?? ""} button="Save" onClose={() => setOrdOpen(false)}
        onSave={async (v) => { await saveOrderNo(batch.id, v); setOrdOpen(false); onChanged("Order no. saved"); }} />}
      {refunding && <OrderRefundedDialog batch={batch} data={data} onClose={() => setRefunding(false)} onSaved={(msg) => { setRefunding(false); onChanged(msg); }} />}
    </div>,
    document.body,
  );
}

/** Confirm a card payment: the bank's three lines, once it's no longer pending. */
function ConfirmPaymentDialog({ payment, data, onClose, onSaved }: { payment: StockPayment; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState({ paid: "", non_gbp_fee: "", purchase_fee: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  useEscape(onClose);
  const save = async () => {
    const v = { paid: money(f.paid), non_gbp_fee: money(f.non_gbp_fee), purchase_fee: money(f.purchase_fee) };
    if (v.paid == null || v.non_gbp_fee == null || v.purchase_fee == null) return;
    setSaving(true); setError(null);
    try { await confirmPayment(payment, data, v as { paid: number; non_gbp_fee: number; purchase_fee: number }); onSaved("Payment confirmed"); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Payment">
        <ModalHead title={`Payment · ${dateLabel(payment.paid_on)}`} onClose={onClose} />
        <label className={s.fi}><span>Paid £</span><input className={s.inp} inputMode="decimal" value={f.paid} onChange={set("paid")} aria-label="Paid" /></label>
        <div className={s.g2}>
          <label className={s.fi}><span>Non-GBP fee £</span><input className={s.inp} inputMode="decimal" value={f.non_gbp_fee} onChange={set("non_gbp_fee")} aria-label="Non-GBP fee" /></label>
          <label className={s.fi}><span>Purchase fee £</span><input className={s.inp} inputMode="decimal" value={f.purchase_fee} onChange={set("purchase_fee")} aria-label="Purchase fee" /></label>
        </div>
        {error && <div className={s.err}>{error}</div>}
        {/* Save waits until all three lines are filled in, so no message ever pushes the pop-up taller */}
        <button className={s.btnw} disabled={saving || [f.paid, f.non_gbp_fee, f.purchase_fee].some((v) => money(v) == null)} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** Fleek Order refunded (mockup v59–60): Refund £, filled in with everything the bundle cost; the line says what will happen. */
function FleekRefundDialog({ batch, data, onClose, onSaved }: { batch: StockBatch; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const full = fleekFull(batch, data);
  const n = data.items.filter((i) => i.batch_id === batch.id && i.status !== "refunded").length;
  const [v, setV] = useState(full.toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const amt = money(v);
  const isFull = amt != null && amt >= full - 0.005;
  const save = async () => {
    if (!(amt! > 0) || saving) return;
    setSaving(true); setError(null);
    try { const k = await refundFleek(batch, data, amt!); onSaved(k === "full" ? `Refunded ${gbp(amt!)} to the card. ${n} items in the bin` : `Part refund ${gbp(amt!)} to the card. Off the items’ cost`); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Order refunded">
        <ModalHead title="Order refunded" onClose={onClose} />
        <label className={s.fi}><span>Refund £</span><input className={s.inp} inputMode="decimal" aria-label="Refund" value={v} onChange={(e) => setV(e.target.value)} /></label>
        {amt != null && amt > 0 && <span className={s.sub}>{isFull ? `Full refund: ${n} items go to the bin as Refunded` : `Part refund: the items stay, ${gbp(amt)} comes off their cost`}</span>}
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || !(amt! > 0)} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** Mark as lost (mockup): the date, and how many items go to the bin. */
function LostDialog({ batch, data, onClose, onSaved }: { batch: StockBatch; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const [on, setOn] = useState(todayIso());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const n = data.items.filter((i) => i.batch_id === batch.id && ["paid", "in_transit"].includes(i.status)).length;
  const save = async () => {
    if (!on || saving) return;
    setSaving(true); setError(null);
    try { await markLost(batch, on); onSaved(`${batch.proxy} ${batch.number} lost. ${n} item${n === 1 ? "" : "s"} moved to the bin`); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm, s.ovis)} role="dialog" aria-modal="true" aria-label={`Batch ${batch.number} lost`}>
        <ModalHead title={`Batch ${batch.number} lost`} onClose={onClose} />
        <div className={s.fi}><span>Lost on</span><div className={s.dp}><DatePicker value={on || null} onChange={(d) => setOn(d ?? "")} placeholder="Pick a date" /></div></div>
        <span className={s.sub}>{n} item{n === 1 ? "" : "s"} go to the bin as Lost</span>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || !on} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** A lost batch's refund (mockup v57): Imported in ¥ into the Neokyo wallet (Neokyo credits refunds there), Wholesale in £. Or No refund. */
export function LostRefundDialog({ batch, data, onClose, onSaved }: { batch: StockBatch; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const imported = sourceOf(batch, data).kind === "imported", cur = sourceOf(batch, data).currency;
  const [v, setV] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const save = async (amount: number) => {
    if (saving) return;
    setSaving(true); setError(null);
    try { await saveLostRefund(batch, data, amount); onSaved(!amount ? "No refund. Claim closed" : imported ? `${cur === "¥" ? "¥" : cur + " "}${Math.round(amount).toLocaleString("en-GB")} back in the wallet. Claim closed` : `Refund ${gbp(amount)} saved. Claim closed`); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={`Batch ${batch.number} refund`}>
        <ModalHead title={`Batch ${batch.number} refund`} onClose={onClose} />
        <label className={s.fi}><span>{imported ? `Refund to wallet ${cur}` : "Refund £"}</span><input className={s.inp} inputMode={imported ? "numeric" : "decimal"} aria-label="Refund" value={v} onChange={(e) => setV(e.target.value)} /></label>
        {error && <div className={s.err}>{error}</div>}
        <div style={{ display: "flex", gap: 8 }}>
          <button className={s.btn} style={{ flex: 1 }} disabled={saving} onClick={() => save(0)}>No refund</button>
          <button className={s.btnw} style={{ flex: 1 }} disabled={saving || !(money(v)! > 0)} onClick={() => save(money(v)!)}>Save</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Batch ⋯ → Add item (mockup v94): a name, and Paid / Free as ticks. Paid joins the bundle (no price to type). */
function AddItemDialog({ initial, onClose, onSave }: { initial: string; onClose: () => void; onSave: (v: string, free: boolean) => Promise<void> }) {
  const [v, setV] = useState(initial), [free, setFree] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const go = async () => { if (saving) return; setSaving(true); setError(null); try { await onSave(v, free); } catch (e: any) { setError(e?.message || "Couldn't add it."); setSaving(false); } };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Add item">
        <ModalHead title="Add item" onClose={onClose} />
        <label className={s.fi}><span>Name</span><input className={s.inp} autoFocus aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(); }} /></label>
        <div className={s.cbrow} role="radiogroup" aria-label="Paid or free">
          {([["Paid", false], ["Free", true]] as const).map(([t, f]) => (
            <button key={t} type="button" role="radio" aria-checked={free === f} aria-pressed={free === f} className={s.tick} onClick={() => setFree(f)}>{t}<span className={s.box} /></button>
          ))}
        </div>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={go}>Add</button>
      </div>
    </div>,
    document.body,
  );
}

/** One text field and a button (the Details pencil pop-up's family): Order no., Add free item. */
function TextDialog({ title, label, initial, button, onClose, onSave }: { title: string; label: string; initial: string; button: string; onClose: () => void; onSave: (v: string) => Promise<void> }) {
  const [v, setV] = useState(initial), [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const go = async () => { if (saving) return; setSaving(true); setError(null); try { await onSave(v); } catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); } };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={title}>
        <ModalHead title={title} onClose={onClose} />
        <label className={s.fi}><span>{label}</span><input className={s.inp} autoFocus aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(); }} /></label>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={go}>{button}</button>
      </div>
    </div>,
    document.body,
  );
}

/** Checkout fees (mockup v53): tick the Fleek bundles bought in one checkout, type the fees; split by price in whole pennies. */
function CheckoutFeesDialog({ batch, data, onClose, onSaved }: { batch: StockBatch; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const bundles = data.batches.filter((b) => b.status === "pending" && sourceOf(b, data)?.kind === "wholesale" && data.items.some((i) => i.batch_id === b.id));
  const [sel, setSel] = useState<Set<string>>(new Set([batch.id]));
  const [fee, setFee] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const save = async () => {
    const v = money(fee);
    if (v == null || !sel.size || saving) return;
    setSaving(true); setError(null);
    try { await applyCheckoutFees(bundles.filter((b) => sel.has(b.id)).map((b) => b.id), v); onSaved("Checkout fees saved"); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Checkout fees">
        <ModalHead title="Checkout fees" onClose={onClose} />
        <div className={cx(s.picks, s.ords)} role="group" aria-label="Bundles in this checkout">
          {bundles.map((b) => {
            const its = data.items.filter((i) => i.batch_id === b.id), f = its[0];
            return (
              <button key={b.id} type="button" className={s.tick} aria-pressed={sel.has(b.id)}
                onClick={() => setSel((x) => { const n = new Set(x); n.has(b.id) ? n.delete(b.id) : n.add(b.id); return n; })}>
                <span className={s.mono}>{f?.code.replace(/-\d+$/, "")}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}><span className={s.bn}>{f?.name}</span></span>
                <span style={{ display: "flex", alignItems: "center", gap: 12 }}><span style={{ fontVariantNumeric: "tabular-nums" }}>{gbp(its.reduce((a, i) => a + (i.paid ?? 0), 0))}</span><span className={s.box} /></span>
              </button>
            );
          })}
        </div>
        <label className={s.fi}><span>Fees £</span><input className={s.inp} inputMode="decimal" aria-label="Checkout fees" value={fee} onChange={(e) => setFee(e.target.value)} /></label>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || money(fee) == null || !sel.size} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Order refunded (mockup v48–51): from the batch ⋯ (pick the order; a bundle counts once) or from the item ⋯ (that
 * order only). Its yen goes back to the wallet with everything it cost, fees included (Alex, 4 Dec): nothing is lost.
 */
export function OrderRefundedDialog({ batch, order, data, onClose, onSaved }: { batch?: StockBatch; order?: string; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const orders = [...new Map(data.items.filter((i) => (order ? i.order_ref === order : i.batch_id === batch?.id) && i.status === "paid" && i.order_ref).map((i) => [i.order_ref!, i])).values()];
  const [sel, setSel] = useState(orders[0]?.order_ref ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const pcs = data.items.filter((i) => i.order_ref === sel);
  const save = async () => {
    if (!sel || saving) return;
    setSaving(true); setError(null);
    try { await refundOrder(sel); onSaved("Refunded · back to the wallet"); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  const label = (o: StockItem) => (
    <>
      <span className={s.mono}>{o.code}</span>
      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <span className={s.bn}>{o.name}</span>
        {o.pieces > 1 && <span className={cx(s.chip, s.ppill)} style={{ "--c": "#8a8f98", flex: "none", marginLeft: 0 } as React.CSSProperties}>{o.pieces} pieces</span>}
      </span>
    </>
  );
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Order refunded">
        <ModalHead title="Order refunded" onClose={onClose} />
        <div className={cx(s.picks, s.ords)} role={order ? undefined : "radiogroup"} aria-label="Order">
          {order
            ? orders.map((o) => <div key={o.order_ref} className={s.tick} style={{ cursor: "default" }}>{label(o)}<span /></div>)
            : orders.map((o) => (
              <button key={o.order_ref} type="button" className={s.tick} role="radio" aria-checked={o.order_ref === sel} aria-pressed={o.order_ref === sel} onClick={() => setSel(o.order_ref!)}>
                {label(o)}<span className={s.box} />
              </button>
            ))}
        </div>
        <div>
          <div className={s.kvr}><span>Back to the wallet</span><span>¥{Math.round(pcs.reduce((a, i) => a + pieceYen(i, data), 0)).toLocaleString("en-GB")}</span></div>
        </div>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || !sel} onClick={save}>Mark refunded</button>
      </div>
    </div>,
    document.body,
  );
}

const todayIso = () => new Date().toLocaleDateString("en-CA");
const money = (v: string) => { const n = parseFloat(v.replace(/[£,\s]/g, "")); return Number.isFinite(n) ? n : null; };

export function ShipDialog({ batch, reopen = true, currency, onClose, onShipped }: {
  batch: StockBatch;
  /** Imported: the site's currency, for Shipping ¥ (Eryk, 7 Dec). */
  currency?: string;
  /** Start the source's next collecting batch (Imported); not for Wholesale. */
  reopen?: boolean;
  onClose: () => void;
  onShipped: (next: number | null) => void;
}) {
  const [f, setF] = useState({ shipped_on: todayIso(), carrier: "", shipping_paid: "", shipping_non_gbp_fee: "", shipping_purchase_fee: "", shipping_yen: "", tracking: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Every cost has to be typed (0 when there's none), so a blank never counts as £0.
  const missing = [f.shipping_paid, f.shipping_non_gbp_fee, f.shipping_purchase_fee, ...(currency ? [f.shipping_yen] : [])].some((v) => money(v) == null);

  const save = async () => {
    if (saving || !f.shipped_on) return;
    setSaving(true);
    setError(null);
    try {
      const next = await shipBatch(batch, {
        shipped_on: f.shipped_on, carrier: f.carrier, tracking: f.tracking,
        shipping_paid: money(f.shipping_paid), shipping_non_gbp_fee: money(f.shipping_non_gbp_fee), shipping_purchase_fee: money(f.shipping_purchase_fee),
        shipping_yen: currency && money(f.shipping_yen) != null ? Math.round(money(f.shipping_yen)!) : null,
      }, reopen);
      onShipped(next);
    } catch (e: any) {
      setError(e?.message || "Couldn't save it.");
      setSaving(false);
    }
  };

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm, s.ovis)} role="dialog" aria-modal="true" aria-label={`Ship batch ${batch.number}`}>
        <ModalHead title={`Ship batch ${batch.number}`} onClose={onClose} />
        <div className={s.g2}>
          <div className={s.fi}><span>Shipped</span><div className={s.dp}><DatePicker value={f.shipped_on || null} onChange={(d) => setF((p) => ({ ...p, shipped_on: d ?? "" }))} placeholder="Pick a date" /></div></div>
          <label className={s.fi}><span>Carrier</span><input className={s.inp} value={f.carrier} onChange={set("carrier")} aria-label="Carrier" /></label>
        </div>
        {/* The bank's three lines for the shipping payment: the charge, then its two fees. */}
        {currency ? (
          // Shipping in the site's currency too, so a refund in yen can be valued exactly (Eryk, 7 Dec; mockup v58)
          <div className={s.g2}>
            <label className={s.fi}><span>Shipping {currency}</span><input className={s.inp} inputMode="numeric" value={f.shipping_yen} onChange={set("shipping_yen")} aria-label="Shipping on the site" /></label>
            <label className={s.fi}><span>Shipping £</span><input className={s.inp} inputMode="decimal" value={f.shipping_paid} onChange={set("shipping_paid")} aria-label="Shipping paid" /></label>
          </div>
        ) : <label className={s.fi}><span>Shipping £</span><input className={s.inp} inputMode="decimal" value={f.shipping_paid} onChange={set("shipping_paid")} aria-label="Shipping paid" /></label>}
        <div className={s.g2}>
          <label className={s.fi}><span>Non-GBP fee £</span><input className={s.inp} inputMode="decimal" value={f.shipping_non_gbp_fee} onChange={set("shipping_non_gbp_fee")} aria-label="Shipping non-GBP fee" /></label>
          <label className={s.fi}><span>Purchase fee £</span><input className={s.inp} inputMode="decimal" value={f.shipping_purchase_fee} onChange={set("shipping_purchase_fee")} aria-label="Shipping non-GBP purchase fee" /></label>
        </div>
        <label className={s.fi}><span>Tracking</span><input className={s.inp} value={f.tracking} onChange={set("tracking")} aria-label="Tracking number" /></label>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || !f.shipped_on || missing} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** Arrived (mockup 'arrive'): arrival date, customs, other costs. Its items go To check. */
export function ArriveDialog({ batch, onClose, onArrived }: {
  batch: StockBatch;
  onClose: () => void;
  onArrived: () => void;
}) {
  const [f, setF] = useState({ arrived_on: todayIso(), customs: "", other_costs: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  useEscape(onClose);

  const save = async () => {
    if (saving || !f.arrived_on) return;
    setSaving(true);
    setError(null);
    try {
      await arriveBatch(batch, { arrived_on: f.arrived_on, customs: money(f.customs), other_costs: money(f.other_costs) });
      onArrived();
    } catch (e: any) {
      setError(e?.message || "Couldn't save it.");
      setSaving(false);
    }
  };

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm, s.ovis)} role="dialog" aria-modal="true" aria-label={`Batch ${batch.number} arrived`}>
        <ModalHead title={`Batch ${batch.number} arrived`} onClose={onClose} />
        <div className={s.fi}><span>Arrived</span><div className={s.dp}><DatePicker value={f.arrived_on || null} onChange={(d) => setF((p) => ({ ...p, arrived_on: d ?? "" }))} placeholder="Pick a date" /></div></div>
        <div className={s.g2}>
          <label className={s.fi}><span>Customs £</span><input className={s.inp} inputMode="decimal" value={f.customs} onChange={set("customs")} aria-label="Customs" /></label>
          <label className={s.fi}><span>Other £</span><input className={s.inp} inputMode="decimal" value={f.other_costs} onChange={set("other_costs")} aria-label="Other costs" /></label>
        </div>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || !f.arrived_on} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

type Draft = { out?: "ready" | "kept" | "damaged"; needs: Needs; by: "Eryk" | "Alex" | null; refund: string };
const NEED_TICKS = [
  { key: "steam", label: "Steam", Icon: Wind },
  { key: "repair", label: "Alter", Icon: Scissors },
  { key: "measure", label: "Measure", Icon: Ruler },
] as const;

/** The three icon ticks (Steam · Repair · Measure), as in Add stock. */
export function NeedTicks({ value, onChange, small }: { value: Needs; onChange: (n: Needs) => void; small?: boolean }) {
  return (
    <div className={cx(s.jobs, small && s.jobsSm)}>
      {NEED_TICKS.map(({ key, label, Icon }) => (
        <button key={key} type="button" className={s.tick} aria-pressed={value[key]} aria-label={label} title={label}
          onClick={() => onChange({ ...value, [key]: !value[key] })}>
          <Icon className="w-[18px] h-[18px]" strokeWidth={2} /><span className={s.box} />
        </button>
      ))}
    </div>
  );
}

/** The whole-batch arrival check (mockup 'check'): All ready in one tap, then the exceptions. */
export function CheckDialog({ batch, data, onClose, onSaved }: {
  batch: StockBatch;
  data: StockData;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const its: StockItem[] = data.items.filter((i) => i.batch_id === batch.id && i.status === "to_check")
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  // Measure is ticked by default; who kept it has to be picked (Eryk, 26 Nov).
  const blank: Draft = { needs: { steam: false, repair: false, measure: true }, by: null, refund: "" };
  const [d, setD] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const get = (id: string) => d[id] ?? blank;
  const put = (id: string, patch: Partial<Draft>) => setD((p) => ({ ...p, [id]: { ...(p[id] ?? blank), ...patch } }));
  // Checked = an outcome, and for Kept also who kept it.
  const done = its.filter((i) => { const x = get(i.id); return x.out && (x.out !== "kept" || x.by); }).length;
  useEscape(onClose);

  const save = async () => {
    if (saving || done < its.length) return;
    setSaving(true);
    setError(null);
    try {
      const outcomes = new Map<string, CheckOutcome>(its.map((i) => {
        const x = get(i.id);
        return [i.id, x.out === "ready" ? { out: "ready", needs: x.needs } : x.out === "kept" ? { out: "kept", by: x.by! } : { out: "damaged", refund: money(x.refund) }];
      }));
      await checkItems(batch, outcomes);
      // Kept items: email each one's invoice (a PDF) to whoever kept it.
      const kept = its.filter((i) => get(i.id).out === "kept");
      const failed: string[] = [];
      for (const i of kept) { try { await sendInvoice(i.id); } catch { failed.push(i.code); } }
      onSaved(`Check saved. Costs and floor prices final${kept.length ? ` · invoice emailed for ${kept.length - failed.length} kept` : ""}${failed.length ? ` · not sent: ${failed.join(", ")}` : ""}`);
    } catch (e: any) {
      setError(e?.message || "Couldn't save it.");
      setSaving(false);
    }
  };

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      {/* Compact (Eryk's sketch, 26 Nov; mockup v127): one fixed-height row per item. Before choosing: Ready | Kept and a
          small Damaged icon. After: a pill of the choice by the name, its follow-up on the right, and a back button.
          One fixed size and fixed rows, so nothing moves. */}
      <div className={cx(s.modal, s.gapsm, s.wide, s.chkm)} role="dialog" aria-modal="true" aria-label={`Batch ${batch.number} arrival check`}>
        <ModalHead title={`Batch ${batch.number} · arrival check`} onClose={onClose} />
        <div className={s.chkhead}>
          <span className={s.chip} style={{ "--c": "#8a8f98" } as React.CSSProperties}>{done} of {its.length} checked</span>
          <button className={cx(s.btn, s.sm)} onClick={() => setD((p) => Object.fromEntries(its.map((i) => [i.id, { ...(p[i.id] ?? blank), out: p[i.id]?.out ?? "ready" }])))}>All ready</button>
        </div>
        <div className={cx(s.chklist, s.fill)}>
          {its.map((i) => {
            const x = get(i.id);
            return (
              <div key={i.id} className={s.ckrow}>
                <span className={s.mono}>{i.code}</span>
                <span className={s.ckn}>
                  <span className={s.bn}>{i.name}</span>
                  {x.out === "ready" && <span className={s.chip} style={{ "--c": "#8a8f98" } as React.CSSProperties}>Ready</span>}
                  {x.out === "kept" && <StatusChip status="kept" />}
                  {x.out === "damaged" && <span className={s.dmgi} title="Damaged" aria-label="Damaged"><PackageX className="w-4 h-4" /></span>}
                </span>
                <span className={s.ckr}>
                  {!x.out ? (
                    <>
                      <div className={s.seg} role="group" aria-label={`Outcome for ${i.name}`}>
                        <button onClick={() => put(i.id, { out: "ready" })}>Ready</button>
                        <button onClick={() => put(i.id, { out: "kept" })}>Kept</button>
                      </div>
                      <button className={s.ckb} onClick={() => put(i.id, { out: "damaged" })} aria-label="Damaged" title="Damaged"><PackageX className="w-4 h-4" /></button>
                    </>
                  ) : (
                    <>
                      {x.out === "ready" && <NeedTicks value={x.needs} onChange={(n) => put(i.id, { needs: n })} small />}
                      {x.out === "kept" && (
                        // Same tick boxes as Steam / Repair / Measure; one of the two.
                        <div className={cx(s.jobs, s.jobsSm)} role="radiogroup" aria-label="Kept by">
                          {(["Eryk", "Alex"] as const).map((w) => (
                            <button key={w} type="button" role="radio" aria-checked={x.by === w} aria-pressed={x.by === w} className={s.tick} onClick={() => put(i.id, { by: w })}>
                              {w}<span className={s.box} />
                            </button>
                          ))}
                        </div>
                      )}
                      {x.out === "damaged" && (
                        <label className={cx(s.fi, s.ckref)}><span>Refund £</span><input className={s.inp} inputMode="decimal" value={x.refund} onChange={(e) => put(i.id, { refund: e.target.value })} aria-label="Refund" /></label>
                      )}
                      <button className={s.ckb} onClick={() => put(i.id, { out: undefined })} aria-label="Back" title="Back"><Undo2 className="w-[15px] h-[15px]" /></button>
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || done < its.length} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
