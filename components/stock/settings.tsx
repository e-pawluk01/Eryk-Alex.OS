"use client";

// Stock settings (mockup: wrench next to the bin and wallet). For now only Buying: the sources stock is bought from
// (Eryk, 29 Nov). Imported = proxies, Wholesale = sellers. More can be added; a source with batches can't be removed.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, X, Check, ChevronDown } from "lucide-react";
import { StockData, StockSource, saveSources, SOURCE_COLOURS } from "@/lib/stock";
import { ModalHead, cx, cvar } from "./ui";
import s from "./stock.module.css";

type Kind = StockSource["kind"];
const KIND_LABEL: Record<Kind, string> = { imported: "Imported", wholesale: "Wholesale" };

export function SettingsDialog({ data, onClose, onSaved }: { data: StockData; onClose: () => void; onSaved: (msg: string) => void }) {
  const [kind, setKind] = useState<Kind | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") (kind ? setKind(null) : onClose()); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [kind, onClose]);

  const names = (k: Kind) => data.settings.sources.filter((x) => x.kind === k).map((x) => x.name).join(", ") || "None";
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      {kind ? <SourcesDialog kind={kind} data={data} onBack={() => setKind(null)} onSaved={onSaved} /> : (
        <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Stock settings">
          <ModalHead title="Stock settings" onClose={onClose} />
          <div>
            <span className={s.lbl}>Buying</span>
            {(["imported", "wholesale"] as Kind[]).map((k) => (
              <button key={k} className={s.srow} onClick={() => setKind(k)}>
                <span>{KIND_LABEL[k]}</span><span className={s.sv}>{names(k)} ›</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

function SourcesDialog({ kind, data, onBack, onSaved }: { kind: Kind; data: StockData; onBack: () => void; onSaved: (msg: string) => void }) {
  const all = data.settings.sources, list = all.filter((x) => x.kind === kind);
  const [f, setF] = useState({ name: "", code: "", currency: "" });
  const [where, setWhere] = useState<StockSource["where"]>(kind === "wholesale" ? "Seller" : "Marketplace");
  const [whereOpen, setWhereOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = f.name.trim(), code = f.code.trim().toUpperCase(), currency = f.currency.trim();
  const taken = all.some((x) => x.name.toLowerCase() === name.toLowerCase() || x.code === code);
  // + waits until it's filled in properly, so no message pushes the pop-up taller.
  const ok = !!name && /^[A-Z]{1,4}$/.test(code) && !!currency && !taken;
  const hasBatches = (n: string) => data.batches.some((b) => b.proxy === n);

  const save = async (next: StockSource[], msg: string) => {
    setSaving(true); setError(null);
    try { await saveSources(next); onSaved(msg); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  const add = () => ok && !saving && save([...all, { name, kind, code, currency, where, colour: SOURCE_COLOURS[all.length % SOURCE_COLOURS.length], options: [] }], `${name} added`);

  return (
    <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={`${KIND_LABEL[kind]} sources`}>
      <ModalHead title={`${KIND_LABEL[kind]} sources`} onClose={onBack} />
      <div>
        {list.map((x) => (
          <div key={x.name} className={s.plrow}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className={cx(s.chip, s.spill)} style={cvar(x.colour)}>{x.name}</span>
              <span className={s.sub}>{x.code} · {x.currency} · {x.where}</span>
            </span>
            {/* A source with batches stays, so its batches keep their name. */}
            <button className={s.x} disabled={saving || hasBatches(x.name)} aria-label={`Remove ${x.name}`}
              title={hasBatches(x.name) ? `${x.name} has batches` : `Remove ${x.name}`}
              onClick={() => save(all.filter((y) => y.name !== x.name), `${x.name} removed`)}><X className="w-4 h-4" /></button>
          </div>
        ))}
      </div>
      <div className={s.g2}>
        <label className={s.fo}><span>Name</span><input className={s.inp} aria-label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className={s.fo}><span>ID code</span><input className={s.inp} aria-label="ID code" maxLength={4} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
      </div>
      <div className={s.pladd}>
        <div className={s.g2} style={{ flex: 1 }}>
          <label className={s.fo}><span>Currency</span><input className={s.inp} aria-label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label>
          <div className={s.fo}>
            <span>Bought from</span>
            <div className={s.dd} style={{ position: "relative" }}>
              <button type="button" className={cx(s.inp, s.ddb)} aria-haspopup="listbox" aria-expanded={whereOpen} aria-label="Bought from" onClick={() => setWhereOpen(!whereOpen)}>
                <span>{where}</span><ChevronDown className="w-[14px] h-[14px]" />
              </button>
              {whereOpen && (
                <div className={s.ddm} role="listbox" aria-label="Bought from" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0 }}>
                  {(["Marketplace", "Seller"] as const).map((o) => (
                    <button key={o} type="button" role="option" aria-selected={o === where} onClick={() => { setWhere(o); setWhereOpen(false); }}>
                      <span>{o}</span>{o === where && <Check className="w-[14px] h-[14px]" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        <button className={s.addbtn} disabled={!ok || saving} onClick={add} aria-label="Add source" title="Add source"><Plus className="w-[18px] h-[18px]" /></button>
      </div>
      {error && <div className={s.err}>{error}</div>}
    </div>
  );
}
