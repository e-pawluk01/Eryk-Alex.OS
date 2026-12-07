"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, ChevronDown, Check, Wind, Scissors, Ruler } from "lucide-react";
import { addItem, addOrder, addWholesale, applyCheckoutFees, StockData, StockBatch, Source, StockSource, NEOKYO_ORDER_FEE } from "@/lib/stock";
import { PaidByPick, walletPay } from "./wallet";
import s from "./stock.module.css";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");
const SOURCES: { key: Source; label: string }[] = [
  { key: "imported", label: "Imported" },
  { key: "wholesale", label: "Wholesale" },
  { key: "donated", label: "Donated" },
  { key: "online", label: "One-off" }, // was "Bought online" (Eryk, 29 Nov)
];
const NEEDS = [
  { key: "steam", label: "Steam", Icon: Wind },
  { key: "repair", label: "Repair", Icon: Scissors },
  { key: "measure", label: "Measure", Icon: Ruler },
] as const;

type Form = {
  name: string; brand: string; category_id: string | null;
  site_yen: string; pieces: string; bought_on: string; link: string; item_cost: string; ckfee: string;
  needs: { steam: boolean; repair: boolean; measure: boolean };
};
const EMPTY: Form = {
  name: "", brand: "", category_id: null, site_yen: "", pieces: "1", bought_on: "", link: "", item_cost: "", ckfee: "",
  needs: { steam: false, repair: false, measure: true }, // Measure ticked by default (Eryk, 26 Nov)
};
/** "£6.58", "6.58" or "" → 6.58 / null */
const money = (v: string) => { const n = parseFloat(v.replace(/[£¥,\s]/g, "")); return Number.isFinite(n) ? n : null; };

export function AddStockDialog({ data, onClose, onAdded }: {
  data: StockData;
  onClose: () => void;
  onAdded: (another: boolean) => void;
}) {
  const [src, setSrc] = useState<Source>("imported");
  const [f, setF] = useState<Form>(EMPTY);
  // Which dropdown is open: Category, or the source's Marketplace list.
  const [openDd, setOpenDd] = useState<"cat" | "mkt" | "src" | null>(null);
  const catOpen = openDd !== null, setCatOpen = (v: boolean) => { if (!v) setOpenDd(null); };
  // The source picked on Imported and on Wholesale (the first one until another is tapped).
  const [picked, setPicked] = useState<{ imported?: string; wholesale?: string }>({});
  // Imported: usually the site price includes shipping to the warehouse; untick when it doesn't (Alex, 3 Dec).
  const [whIncluded, setWhIncluded] = useState(true);
  // Imported from Neokyo: paid by card or from the wallet; asked once per payment (Add another keeps it).
  const [paidBy, setPaidBy] = useState<"card" | "wallet">("card");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After Add: just a confirmation, no code (Eryk, 27 Nov), and the batch it went into (imported only).
  const [added, setAdded] = useState<{ batch: StockBatch | null } | null>(null);
  // Imported: "Add another" keeps the next order on the same bank payment (of the same source).
  // Wholesale (Eryk, 4 Dec; mockup v54): the checkout fees of the bundles added in one go, split again after each one.
  const [ckRun, setCkRun] = useState<string[]>([]);
  const [payment, setPayment] = useState<{ id: string; source: string; kind: "card" | "wallet" } | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [more, setMore] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const catBtnRef = useRef<HTMLButtonElement>(null);
  const mktBtnRef = useRef<HTMLButtonElement>(null);
  const srcBtnRef = useRef<HTMLButtonElement>(null);
  const [catPos, setCatPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  // Add waits until what's needed is filled in (imported: a site price and whole pieces), so no message pushes the pop-up taller.
  const bought = src === "imported" || src === "wholesale";
  const ready = !!f.name.trim() && (!bought || ((money(f.site_yen) ?? 0) > 0 && Number.isInteger(Number(f.pieces)) && Number(f.pieces) >= 1));

  // Imported / Wholesale: the sources of that kind, and the one picked. Its item goes into that source's collecting batch (or starts one).
  const sourcesOf = (k: "imported" | "wholesale") => data.settings.sources.filter((x) => x.kind === k);
  const sourceFor = (k: Source): StockSource | undefined => {
    if (k !== "imported" && k !== "wholesale") return undefined;
    const list = sourcesOf(k);
    return list.find((x) => x.name === picked[k]) ?? list[0];
  };
  const source = sourceFor(src);

  const categories = data.categories.filter((c) => c.active);
  const catName = categories.find((c) => c.id === f.category_id)?.name;

  // One size for every source: the Imported form's (the longest), measured on this screen, so nothing hides under the fade.
  useLayoutEffect(() => {
    const measure = () => { if (measureRef.current) setHeight(measureRef.current.offsetHeight); };
    measure();
    document.fonts?.ready.then(measure);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // Soft fade at the bottom while more fields are hidden below.
  const checkFade = () => {
    const el = scrollRef.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };
  useLayoutEffect(checkFade, [src, height, added]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") (catOpen ? setCatOpen(false) : onClose()); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [catOpen, onClose]);

  const openList = (which: "cat" | "mkt" | "src") => {
    const r = (which === "cat" ? catBtnRef : which === "mkt" ? mktBtnRef : srcBtnRef).current?.getBoundingClientRect();
    if (!r) return;
    const n = which === "cat" ? categories.length : which === "mkt" ? (source?.options.length ?? 0) : (src === "imported" || src === "wholesale" ? sourcesOf(src).length : 0);
    const listH = Math.min(260, n * 38 + 8);
    const up = r.bottom + 6 + listH > window.innerHeight - 8;
    setCatPos({ top: up ? r.top - 6 - listH : r.bottom + 6, left: r.left, width: r.width });
    setOpenDd(which);
  };
  const openCat = () => openList("cat");

  const save = async (another: boolean) => {
    if (!ready || saving) return;
    const yen = money(f.site_yen), pieces = Number(f.pieces);
    setSaving(true);
    setError(null);
    try {
      let batch: StockBatch | null = null;
      const order = { name: f.name, brand: f.brand, category_id: f.category_id, pieces, bought_on: f.bought_on, link: f.link };
      if (src === "imported" && source) {
        const same = payment?.source === source.name ? payment : null, kind = same ? same.kind : source.name === "Neokyo" ? paidBy : "card";
        let by: { kind: "card" } | { kind: "wallet"; rate: number } = { kind: "card" };
        if (kind === "wallet") {
          const w = walletPay(data, Math.round(yen!) + NEOKYO_ORDER_FEE);
          if ("short" in w) { setError(w.short); setSaving(false); return; }
          by = { kind: "wallet", rate: w.rate };
        }
        const r = await addOrder({ ...order, site_yen: Math.round(yen!), whIncluded }, same?.id ?? null, source, by);
        setPayment(another ? { id: r.paymentId, source: source.name, kind } : null);
        if (!another) setPaidBy("card");
        batch = r.batch;
      } else if (src === "wholesale" && source) {
        batch = (await addWholesale({ ...order, price: yen! }, source)).batch;
        const run = [...ckRun, batch.id], fee = money(f.ckfee);
        if (fee != null && fee > 0) await applyCheckoutFees(run, fee);
        setCkRun(another ? run : []);
      } else {
        await addItem({ source: src, name: f.name, brand: f.brand, category_id: f.category_id, bought_on: f.bought_on, item_cost: money(f.item_cost), needs: f.needs });
      }
      onAdded(another);
      if (another) { setF({ ...EMPTY, ckfee: src === "wholesale" ? f.ckfee : "" }); setWhIncluded(true); scrollRef.current?.scrollTo({ top: 0 }); }
      else setAdded({ batch });
    } catch (e: any) {
      setError(e?.message || "Couldn't add it.");
    } finally {
      setSaving(false);
    }
  };

  const head = (t: string) => (
    <div className={s.mh}>
      <span className={s.lbl}>{t}</span>
      <button className={s.x} onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
    </div>
  );

  const field = (label: string, k: keyof Form, live: boolean, inputMode?: "decimal" | "numeric") => (
    <label className={s.fo}>
      <span>{label}</span>
      <input className={s.inp} aria-label={label.replace(" £", "")} inputMode={inputMode}
        value={live ? (f[k] as string) : ""} readOnly={!live} tabIndex={live ? undefined : -1}
        onChange={live ? (e) => set(k, e.target.value as never) : undefined} />
    </label>
  );

  const catSel = (live: boolean) => (
    <div className={s.fo}>
      <span>Category</span>
      <div className={s.dd}>
        <button type="button" ref={live ? catBtnRef : undefined} tabIndex={live ? undefined : -1}
          className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={live && openDd === "cat"} aria-label="Category"
          onClick={live ? () => (openDd === "cat" ? setOpenDd(null) : openCat()) : undefined}>
          <span className={live && catName ? "" : s.ddph}>{(live && catName) || "Choose"}</span>
          <ChevronDown className="w-[14px] h-[14px]" />
        </button>
      </div>
    </div>
  );

  const needs = (live: boolean) => (
    <div className={s.fo}>
      <span>Needs</span>
      <div className={s.jobs}>
        {NEEDS.map(({ key, label, Icon }) => (
          <button key={key} type="button" className={s.tick} tabIndex={live ? undefined : -1}
            aria-pressed={live && f.needs[key]} aria-label={label} title={label}
            onClick={live ? () => set("needs", { ...f.needs, [key]: !f.needs[key] }) : undefined}>
            <Icon className="w-[18px] h-[18px]" strokeWidth={2} /><span className={s.box} />
          </button>
        ))}
      </div>
    </div>
  );

  // The source (Eryk, 30 Nov): a dropdown, no batch number.
  const srcRow = (which: "imported" | "wholesale", live: boolean) => (
    <div className={s.fo}>
      <span>Source</span>
      <div className={s.dd}>
        <button type="button" ref={live ? srcBtnRef : undefined} tabIndex={live ? undefined : -1}
          className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={live && openDd === "src"} aria-label="Source"
          onClick={live ? () => (openDd === "src" ? setOpenDd(null) : openList("src")) : undefined}>
          <span>{sourceFor(which)?.name ?? "Choose"}</span>
          <ChevronDown className="w-[14px] h-[14px]" />
        </button>
      </div>
    </div>
  );

  // Marketplace: the source's list as a dropdown (a text field if it has none).
  const mktSel = (src2: StockSource | undefined, live: boolean) => src2 && src2.options.length ? (
    <div className={s.fo}>
      <span>{src2.where}</span>
      <div className={s.dd}>
        <button type="button" ref={live ? mktBtnRef : undefined} tabIndex={live ? undefined : -1}
          className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={live && openDd === "mkt"} aria-label={src2.where}
          onClick={live ? () => (openDd === "mkt" ? setOpenDd(null) : openList("mkt")) : undefined}>
          <span className={live && f.bought_on ? "" : s.ddph}>{(live && f.bought_on) || "Choose"}</span>
          <ChevronDown className="w-[14px] h-[14px]" />
        </button>
      </div>
    </div>
  ) : field(src2?.where ?? "Marketplace", "bought_on", live);

  const fields = (which: Source, live: boolean) => which === "imported" ? (
    <>
      {srcRow("imported", live)}
      {field("Name", "name", live)}
      <div className={s.g2}>{catSel(live)}{field("Brand", "brand", live)}</div>
      {/* The site price in the source's currency and how many pieces (a bundle). The bank's lines go on the payment (Eryk, 27 Nov). */}
      <div className={s.g2}>{field(`Site price ${sourceFor("imported")?.currency ?? "¥"}`, "site_yen", live, "numeric")}{field("Pieces", "pieces", live, "numeric")}</div>
      <div className={s.g2}>{mktSel(sourceFor("imported"), live)}{field("Link", "link", live)}</div>
      {/* Paid by and Warehouse shipping share a row (Eryk, 3 Dec; mockup v47). Paid by: Neokyo, first order of a payment only. */}
      <div className={s.g2}>
        {sourceFor("imported")?.name === "Neokyo" && !(live && payment?.source === "Neokyo")
          ? <PaidByPick value={live ? paidBy : "card"} onChange={setPaidBy} data={data} live={live} /> : <span />}
        <div className={s.fo}>
          <span>Warehouse shipping</span>
          <div className={s.jobs}>
            <button type="button" className={s.tick} title="The site price includes shipping to the warehouse"
              tabIndex={live ? undefined : -1} aria-pressed={live ? whIncluded : true} onClick={live ? () => setWhIncluded(!whIncluded) : undefined}>
              Included<span className={s.box} />
            </button>
          </div>
        </div>
      </div>
    </>
  ) : which === "wholesale" ? (
    <>
      {srcRow("wholesale", live)}
      {field("Name", "name", live)}
      <div className={s.g2}>{catSel(live)}{field("Brand", "brand", live)}</div>
      <div className={s.g2}>{field(`Price ${sourceFor("wholesale")?.currency ?? "£"}`, "site_yen", live, "decimal")}{field("Pieces", "pieces", live, "numeric")}</div>
      <div className={s.g2}>
        <label className={s.fo}>
          <span>{sourceFor("wholesale")?.where ?? "Seller"}</span>
          <input className={s.inp} aria-label="Seller" tabIndex={live ? undefined : -1}
            value={live ? f.bought_on : ""} readOnly={!live} onChange={live ? (e) => set("bought_on", e.target.value) : undefined} />
        </label>
        {field("Link", "link", live)}
      </div>
      {/* One total for the whole checkout; Add another keeps it (mockup v54). */}
      <div className={s.g2}>{field("Checkout fees £", "ckfee", live, "decimal")}<span /></div>
    </>
  ) : which === "online" ? (
    <>
      {field("Name", "name", live)}
      <div className={s.g2}>{catSel(live)}{field("Brand", "brand", live)}</div>
      <div className={s.g2}>{field("Item cost £", "item_cost", live, "decimal")}{field("Bought from", "bought_on", live)}</div>
      {needs(live)}
    </>
  ) : (
    <>
      {field("Name", "name", live)}
      <div className={s.g2}>{catSel(live)}{field("Brand", "brand", live)}</div>
      {needs(live)}
    </>
  );

  const seg = (live: boolean) => (
    <div className={s.seg} role="radiogroup" aria-label="Source">
      {SOURCES.map((o) => (
        <button key={o.key} role="radio" aria-checked={src === o.key} tabIndex={live ? undefined : -1}
          className={src === o.key ? s.on : undefined}
          onClick={live ? () => { setSrc(o.key); setCkRun([]); setError(null); setOpenDd(null); set("bought_on", ""); } : undefined}>
          {o.label}
        </button>
      ))}
    </div>
  );

  const buttons = (live: boolean) => (
    <div className={s.mf}>
      <button className={s.btn} disabled={live && (!ready || saving)} tabIndex={live ? undefined : -1} onClick={live ? () => save(true) : undefined}>Add another</button>
      <button className={s.btnw} disabled={live && (!ready || saving)} tabIndex={live ? undefined : -1} onClick={live ? () => save(false) : undefined}>Add</button>
    </div>
  );

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      {added ? (
        // Same as the app's own save confirmation (Listing saved / Generated SKU).
        <div className="fixed inset-0 z-[101] flex items-center justify-center pointer-events-none">
          <div role="dialog" aria-modal="true" aria-label="Added"
            className="pointer-events-auto relative bg-zinc-950/80 backdrop-blur-3xl border border-white/5 rounded-2xl w-[90%] max-w-sm shadow-2xl shadow-black/50 animate-in fade-in zoom-in-[0.98] duration-300 slide-in-from-bottom-4 p-6 flex flex-col items-center gap-3 text-center">
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent rounded-t-2xl" />
            <span className="text-[9px] uppercase tracking-widest text-emerald-400/80 font-semibold">Added</span>
            {added.batch && (
              <span className="text-[10px] text-white/40 flex items-center justify-center gap-1">
                <Check className="w-3 h-3" /> {added.batch.proxy} {added.batch.number} · {added.batch.status === "pending" ? "Pending" : "Collecting"}
              </span>
            )}
            <button onClick={onClose} style={{ color: "#000" }}
              className="w-full py-2.5 bg-white text-black font-bold uppercase tracking-widest text-[10px] rounded-lg hover:bg-white/90 transition-all mt-2">
              Got it
            </button>
          </div>
        </div>
      ) : (
        <div className={s.modal} role="dialog" aria-modal="true" aria-label="Add stock" style={height ? { height: `min(${height}px, calc(100dvh - 48px))` } : undefined}
          onPointerDown={(e) => { const t = e.target as Node; if (catOpen && !catBtnRef.current?.contains(t) && !mktBtnRef.current?.contains(t) && !srcBtnRef.current?.contains(t)) setCatOpen(false); }}>
          {head("Add stock")}
          {seg(true)}
          <div ref={scrollRef} className={cx(s.addscroll, more && s.more)} onScroll={() => { checkFade(); setCatOpen(false); }}>{fields(src, true)}</div>
          {error && <div className={s.err}>{error}</div>}
          {buttons(true)}
        </div>
      )}

      {/* Invisible copy of the Imported form, only to measure the pop-up's height. */}
      <div ref={measureRef} className={s.modal} aria-hidden="true"
        style={{ visibility: "hidden", pointerEvents: "none", animation: "none", height: "fit-content", inset: "auto", top: 0, left: 0 }}>
        {head("Add stock")}
        {seg(false)}
        <div className={s.addscroll} style={{ flex: "none" }}>{fields("imported", false)}</div>
        {buttons(false)}
      </div>

      {openDd === "src" && catPos && (src === "imported" || src === "wholesale") && (
        <div className={s.ddm} role="listbox" aria-label="Source" style={catPos}>
          {sourcesOf(src).map((x) => (
            <button key={x.name} type="button" role="option" aria-selected={x.name === source?.name}
              onClick={() => { setPicked((p) => ({ ...p, [src]: x.name })); set("bought_on", ""); setOpenDd(null); }}>
              <span>{x.name}</span>{x.name === source?.name && <Check className="w-[14px] h-[14px]" />}
            </button>
          ))}
        </div>
      )}
      {openDd === "mkt" && catPos && source && (
        <div className={s.ddm} role="listbox" aria-label={source.where} style={catPos}>
          {source.options.map((o) => (
            <button key={o} type="button" role="option" aria-selected={o === f.bought_on}
              onClick={() => { set("bought_on", o); setOpenDd(null); }}>
              <span>{o}</span>{o === f.bought_on && <Check className="w-[14px] h-[14px]" />}
            </button>
          ))}
        </div>
      )}
      {openDd === "cat" && catPos && (
        <div className={s.ddm} role="listbox" aria-label="Category" style={catPos}>
          {categories.map((c) => (
            <button key={c.id} type="button" role="option" aria-selected={c.id === f.category_id}
              onClick={() => { set("category_id", c.id); setCatOpen(false); }}>
              <span>{c.name}</span>{c.id === f.category_id && <Check className="w-[14px] h-[14px]" />}
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
