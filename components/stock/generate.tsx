"use client";

// The Listing pop-up (mockup modal 'listing'): what the AI wrote, per platform. After generating several
// items it steps through them ("Generated · 2 of 5", Next). Title and description each have a copy button.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy } from "lucide-react";
import { StockData, StockListing } from "@/lib/stock";
import { ModalHead, cx } from "./ui";
import s from "./stock.module.css";

export function ListingDialog({ ids, data, errors = {}, onClose, onCopied }: { ids: string[]; data: StockData; errors?: Record<string, string[]>; onClose: () => void; onCopied: (msg: string) => void }) {
  const [at, setAt] = useState(0);
  const item = data.items.find((i) => i.id === ids[at]);
  const rows = data.listings.filter((l) => l.item_id === ids[at] && !l.failed);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!item) return null;

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Listing">
        <ModalHead title={ids.length > 1 ? `Generated · ${at + 1} of ${ids.length}` : "Listing"} onClose={onClose} />
        <div className={s.mitem}><span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span><span className={s.mname}>{item.name}</span></div>
        {(errors[ids[at]] ?? []).map((e) => <div key={e} className={s.err}>{e.replace(/^([^:]+): AI service error: /, "$1: ")}</div>)}
        {(rows.length || !errors[ids[at]]) && <ListingBody key={ids[at]} rows={rows} onCopied={onCopied} />}
        {at < ids.length - 1 && <button className={s.btnw} onClick={() => setAt(at + 1)}>Next</button>}
      </div>
    </div>,
    document.body,
  );
}

/** A listing's platforms, title and description, each with a copy button (the pop-up and the item's Listing tab). */
export function ListingBody({ rows, onCopied }: { rows: StockListing[]; onCopied: (msg: string) => void }) {
  const ok = rows.filter((l) => !l.failed);
  const [pf, setPf] = useState<string | null>(null);
  const cur = ok.find((l) => l.platform === pf) ?? ok[0];
  const copy = (what: string, text: string | null) => { navigator.clipboard?.writeText(text ?? "").then(() => onCopied(`${what} copied`), () => onCopied("Couldn't copy")); };
  if (!cur) return <span className={s.sub}>Nothing was written for this item.</span>;
  return (
    <>
      <div className={s.seg} role="radiogroup" aria-label="Platform">
        {ok.map((l) => (
          <button key={l.platform} role="radio" aria-checked={l === cur} className={l === cur ? s.on : undefined} onClick={() => setPf(l.platform)}>{l.platform}</button>
        ))}
      </div>
      <div className={s.fo}>
        <span className={s.lbl}>Title</span>
        <div className={s.cpw}>
          <button className={s.cpb} onClick={() => copy("Title", cur.title)} aria-label="Copy title" title="Copy title"><Copy className="w-4 h-4" /></button>
          <input className={s.inp} readOnly value={cur.title ?? ""} aria-label="Title" />
        </div>
      </div>
      <div className={s.fo}>
        <span className={s.lbl}>Description</span>
        <div className={s.cpw}>
          <button className={s.cpb} onClick={() => copy("Description", cur.description)} aria-label="Copy description" title="Copy description"><Copy className="w-4 h-4" /></button>
          <textarea className={s.inp} readOnly rows={14} value={cur.description ?? ""} aria-label="Description" />
        </div>
      </div>
    </>
  );
}
