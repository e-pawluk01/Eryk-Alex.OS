"use client";

// The Neokyo wallet pop-up (mockup: wallet icon next to the bin and wrench, 27 Nov): balance, what it's worth,
// and Top up — Neokyo can't take part wallet, part card on one bill, so a short wallet is topped up first.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { StockData, walletState, topUpWallet, gbp } from "@/lib/stock";
import { ModalHead, cx } from "./ui";
import s from "./stock.module.css";

const money = (v: string) => { const n = parseFloat(v.replace(/[£¥,\s]/g, "")); return Number.isFinite(n) ? n : null; };

export function WalletDialog({ data, onClose, onSaved }: { data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const w = walletState(data);
  const [f, setF] = useState({ yen: "", paid: "", non_gbp_fee: "", purchase_fee: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async () => {
    const yen = money(f.yen), paid = money(f.paid), fx = money(f.non_gbp_fee), buy = money(f.purchase_fee);
    if (!yen || yen <= 0 || paid == null || fx == null || buy == null) return;
    setSaving(true); setError(null);
    try { await topUpWallet(Math.round(yen), { paid, non_gbp_fee: fx, purchase_fee: buy }); onSaved("Wallet topped up"); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };

  const est = (v: string) => (w.est ? <span className={s.est}>~{v}</span> : v);
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Neokyo wallet">
        <ModalHead title="Neokyo wallet" onClose={onClose} />
        <div>
          <div className={s.kvr}><span>Balance</span><span>¥{Math.round(w.yen).toLocaleString("en-GB")}</span></div>
          <div className={s.kvr}><span>Worth</span><span>{est(gbp(w.gbp))}</span></div>
          <div className={s.kvr}><span>Per ¥1,000</span><span>{w.yen > 0 ? est(gbp(w.gbp / w.yen * 1000)) : "—"}</span></div>
        </div>
        <label className={s.fi}><span>Top up ¥</span><input className={s.inp} inputMode="numeric" value={f.yen} onChange={set("yen")} aria-label="Top up in yen" /></label>
        <label className={s.fi}><span>Paid £</span><input className={s.inp} inputMode="decimal" value={f.paid} onChange={set("paid")} aria-label="Paid" /></label>
        <div className={s.g2}>
          <label className={s.fi}><span>Non-GBP fee £</span><input className={s.inp} inputMode="decimal" value={f.non_gbp_fee} onChange={set("non_gbp_fee")} aria-label="Non-GBP fee" /></label>
          <label className={s.fi}><span>Purchase fee £</span><input className={s.inp} inputMode="decimal" value={f.purchase_fee} onChange={set("purchase_fee")} aria-label="Purchase fee" /></label>
        </div>
        {error && <div className={s.err}>{error}</div>}
        {/* Top up waits until everything is filled in, so no message ever pushes the pop-up taller */}
        <button className={s.btnw} disabled={saving || !(money(f.yen)! > 0) || [f.paid, f.non_gbp_fee, f.purchase_fee].some((v) => money(v) == null)} onClick={save}>Top up</button>
      </div>
    </div>,
    document.body,
  );
}
