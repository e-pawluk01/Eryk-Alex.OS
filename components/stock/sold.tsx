"use client";

// Sold (mockup: Record a sale, Bundle option A, Returned; Eryk, 4 Dec).
//   * Record a sale: Sold for £ and Platform, Fees £ and Shipping £, How it sold (worked out from the prices; Offer |
//     Counter only below the current price), Take down elsewhere, and a quiet "+ Sold with other items" for a bundle.
//   * A bundle: tick the other Live items, what it sold for, Offer | Counter, then a check of each item's share.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Check, Search } from "lucide-react";
import { StockData, StockItem, howSold, recordSale, recordBundle, gbp } from "@/lib/stock";
import { ModalHead, cx } from "./ui";
import s from "./stock.module.css";

/** The how-it-sold pill colours (mockup). */
export const HOW_COLOUR: Record<string, string> = { "Full price": "#199e70", "After price drops": "#3987e5", Offer: "#c98500", Counter: "#9085e9", Bundle: "#d55181" };

export function HowPill({ how, bundle, short }: { how: string | null; bundle?: string | null; short?: boolean }) {
  const k = bundle ? "Bundle" : how ?? "";
  if (!k) return null;
  return <span className={s.chip} style={{ "--c": HOW_COLOUR[k] ?? "#8a8f98" } as React.CSSProperties}>{bundle && !short ? `Bundle ${bundle}` : k}</span>;
}

const money = (v: string) => { const n = parseFloat(v.replace(/[£,\s]/g, "")); return Number.isFinite(n) ? n : null; };

function OfferSeg({ value, onChange }: { value: "Offer" | "Counter" | null; onChange: (v: "Offer" | "Counter") => void }) {
  return (
    <div className={s.seg} role="radiogroup" aria-label="Offer or counter">
      {([["Offer", "They offered, you accepted"], ["Counter", "You countered, they accepted"]] as const).map(([o, t]) => (
        <button key={o} type="button" role="radio" title={t} aria-checked={value === o} className={cx(value === o && s.on)} onClick={() => onChange(o)}>{o}</button>
      ))}
    </div>
  );
}

export function SaleDialog({ item, data, onClose, onSaved }: { item: StockItem; data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const upOn = data.up.filter((u) => u.item_id === item.id).map((u) => u.platform_id);
  const [price, setPrice] = useState("");
  const [platform, setPlatform] = useState(upOn[0] ?? data.platforms[0]?.id ?? "");
  const [fees, setFees] = useState("");
  const [ship, setShip] = useState("");
  const [offer, setOffer] = useState<"Offer" | "Counter" | null>(null);
  const [down, setDown] = useState<string[]>([]);
  const [bundle, setBundle] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set([item.id]));
  const [q, setQ] = useState("");
  const [review, setReview] = useState(false);
  const [ddPos, setDdPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ddRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); if (ddPos) setDdPos(null); else onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, ddPos]);

  const p = money(price), how = p != null && p > 0 ? howSold(item, p) : null;
  const others = upOn.filter((x) => x !== platform);
  const name = (id: string) => data.platforms.find((x) => x.id === id)?.name ?? "";
  const live = data.items.filter((i) => i.status === "live" && i.id !== item.id && (!q.trim() || picked.has(i.id) || `${i.sku ?? ""} ${i.code} ${i.name}`.toLowerCase().includes(q.trim().toLowerCase())));
  const its = [item, ...data.items.filter((i) => i.id !== item.id && picked.has(i.id))];
  const sum = its.reduce((a, i) => a + (i.current_price ?? 0), 0);

  const openDd = () => { const r = ddRef.current?.getBoundingClientRect(); if (r) setDdPos(ddPos ? null : { top: r.bottom + 6, left: r.left, width: r.width }); };
  const save = async () => {
    if (saving) return;
    if (!(p! > 0)) { setError(bundle ? "Type what the bundle sold for" : "Type what it sold for"); return; }
    if (!platform) { setError("Pick the platform"); return; }
    if (bundle && its.length < 2) { setError("Select at least two items"); return; }
    if ((bundle || how?.label === "Offer") && !offer) { setError("Pick Offer or Counter"); return; }
    if (bundle && !review) { setError(null); setReview(true); return; }
    setSaving(true); setError(null);
    try {
      if (bundle) { const code = await recordBundle(its, { total: p!, platformId: platform, fees: money(fees), shipping: money(ship), offer: offer! }, data); onSaved(`Bundle ${code} saved. ${its.length} items sold`); }
      else { await recordSale(item, { price: p!, platformId: platform, fees: money(fees), shipping: money(ship), how: how!.label === "Offer" ? offer! : how!.label, down }, data); onSaved("Sale saved. Clock stopped"); }
    } catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };

  const head = (
    <div className={s.mitem}>
      <span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span>
      <span className={s.mname}>{item.name}</span>
      {item.current_price != null && <span className={s.sub}>{gbp(item.current_price)} now{item.listed_price != null ? ` · listed ${gbp(item.listed_price)}` : ""}</span>}
    </div>
  );
  const priceRow = (
    <div className={s.g2}>
      <label className={s.fi}><span>Sold for £</span><input className={s.inp} inputMode="decimal" aria-label={bundle ? "Bundle sold for" : "Sold price"} value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      <div className={s.dd}>
        <button type="button" ref={ddRef} className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={!!ddPos} aria-label="Platform" onClick={openDd}>
          <span className={platform ? "" : s.ddph}>{platform ? name(platform) : "Platform"}</span><ChevronDown className="w-[14px] h-[14px]" />
        </button>
      </div>
    </div>
  );
  const extra = (
    <div className={s.g2}>
      <label className={s.fi}><span>Fees £</span><input className={s.inp} inputMode="decimal" aria-label="Fees" value={fees} onChange={(e) => setFees(e.target.value)} /></label>
      <label className={s.fi}><span>Shipping £</span><input className={s.inp} inputMode="decimal" aria-label="Shipping" value={ship} onChange={(e) => setShip(e.target.value)} /></label>
    </div>
  );

  let body: React.ReactNode;
  if (review) {
    body = (
      <>
        <ModalHead title="Bundle · each item’s value" onClose={onClose} />
        <p style={{ margin: 0, fontSize: 13 }}>{its.length} items · <b style={{ fontWeight: 600 }}>{gbp(p!)}</b></p>
        <div className={cx(s.blist2)}>
          <div className={s.bcrow}><span className={s.lbl}>Item</span><span className={s.lbl} style={{ textAlign: "right" }}>Current</span><span className={s.lbl} style={{ textAlign: "right" }}>Sold for</span></div>
          {its.map((i) => (
            <div key={i.id} className={s.bcrow}><span className={s.bn}>{i.name}</span><span className={s.sub} style={{ textAlign: "right" }}>{i.current_price != null ? gbp(i.current_price) : "—"}</span>
              <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{gbp(sum ? p! * (i.current_price ?? 0) / sum : p! / its.length)}</span></div>
          ))}
        </div>
        {error && <div className={s.err}>{error}</div>}
        <div style={{ display: "flex", gap: 8 }}>
          <button className={s.btn} style={{ flex: 1 }} onClick={() => setReview(false)}>Back</button>
          <button className={s.btnw} style={{ flex: 1 }} disabled={saving} onClick={save}>Confirm</button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <ModalHead title="Record a sale" onClose={onClose} />
        {head}
        {bundle ? (
          <>
            <button className={s.quiet} onClick={() => { setBundle(false); setPicked(new Set([item.id])); }}>Not a bundle</button>
            <label className={s.bsearch}><Search className="w-4 h-4" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search SKU or name" aria-label="Search SKU or name" autoComplete="off" /></label>
            <div className={s.blist}>
              {live.length ? live.map((i) => (
                <button key={i.id} type="button" className={cx(s.brow, s.tick)} aria-pressed={picked.has(i.id)}
                  onClick={() => setPicked((x) => { const n = new Set(x); n.has(i.id) ? n.delete(i.id) : n.add(i.id); return n; })}>
                  <span className={s.mono}>{i.sku || i.code}</span><span className={s.bn}>{i.name}</span><span>{i.current_price != null ? gbp(i.current_price) : "—"}</span><span className={s.box} />
                </button>
              )) : <div className={s.empty}>No SKU or name matches</div>}
            </div>
            {priceRow}{extra}
            <OfferSeg value={offer} onChange={setOffer} />
          </>
        ) : (
          <>
            {priceRow}{extra}
            {how && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className={s.kvr}><span>How it sold</span><span>{how.label}{how.pct != null ? ` · ${how.pct}% of listed` : ""}</span></div>
                {how.label === "Offer" && <OfferSeg value={offer} onChange={setOffer} />}
              </div>
            )}
            {others.length > 0 && (
              <div className={s.fo}>
                <span>Take down elsewhere</span>
                <div className={s.cbrow}>
                  {others.map((id) => (
                    <button key={id} type="button" className={s.tick} aria-pressed={down.includes(id)} onClick={() => setDown((d) => d.includes(id) ? d.filter((x) => x !== id) : [...d, id])}>{name(id)}<span className={s.box} /></button>
                  ))}
                </div>
              </div>
            )}
            <button className={s.quiet} onClick={() => { setBundle(true); setOffer(null); }}>+ Sold with other items</button>
          </>
        )}
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={save}>{bundle ? "Save bundle" : "Save"}</button>
      </>
    );
  }

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Record a sale">{body}</div>
      {ddPos && (
        <div className={s.ddm} role="listbox" aria-label="Platform" style={ddPos}>
          {data.platforms.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected={x.id === platform} onClick={() => { setPlatform(x.id); setDown((d) => d.filter((y) => y !== x.id)); setDdPos(null); }}>
              <span>{x.name}</span>{x.id === platform && <Check className="w-[14px] h-[14px]" />}
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
