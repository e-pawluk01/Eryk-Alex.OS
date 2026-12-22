"use client";

// Live (mockup v33–36): the stage bar in the item pop-up, its next step and days, the price suggestions,
// the platform pills (take down / reupload), Floor and Hold, and the "Stage 2: what changed?" pop-up.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Clock, Lightbulb, EyeOff, ExternalLink } from "lucide-react";
import { StockData, StockItem, Stage, STAGE_NAME, liveInfo, stageReached, setStage, setHold, takeDown, reupload, everOn, uploadToSite, gbp, cleanLink, setListingLink } from "@/lib/stock";
import { ModalHead, cx } from "./ui";
import s from "./stock.module.css";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The bar (tap a stage to move to it), the next step, days on this stage and, when due, the two suggested prices. */
export function LiveOverview({ item, data, onStage }: { item: StockItem; data: StockData; onStage: (st: Stage) => void }) {
  const info = liveInfo(item, data), down = item.status === "taken_down", reached = stageReached(item.stage);
  return (
    <div className={s.ov} style={{ gap: 14 }}>
      <div className={cx(s.tbar, (item.on_hold || down) && s.held)} role="group" aria-label={`Stage: ${item.stage ? STAGE_NAME[item.stage] : "New"}${item.on_hold ? ", on hold" : ""}`}>
        <div className={cx(s.track, s.grad)}>
          <span className={s.rest} style={{ width: `${100 - reached * 25}%` }} />
          {[25, 50, 75].map((p) => <span key={p} className={s.cut} style={{ left: `${p}%` }} />)}
          {!down && (
            <div className={s.segs}>
              {(["1", "2", "3", "floor"] as Stage[]).map((st) => (
                <button key={st} aria-pressed={item.stage === st} aria-label={STAGE_NAME[st]} title={STAGE_NAME[st]} onClick={() => onStage(st)} />
              ))}
            </div>
          )}
        </div>
      </div>
      {down ? (
        <div className={s.irow}><EyeOff className="w-4 h-4" /><span>Paused {plural(info.paused, "day")}</span></div>
      ) : (
        <>
          {item.stage !== "floor" && (
            <div className={s.irow}><Pencil className="w-4 h-4" /><span>{info.next} {info.dueIn > 0 ? `in ${plural(info.dueIn, "day")}` : "today"}</span></div>
          )}
          <div className={s.irow}><Clock className="w-4 h-4" /><span>{plural(Math.max(0, info.onStage), "day")}</span></div>
          {info.sugg && (
            <div className={s.irow}><Lightbulb className="w-4 h-4" />
              <div className={s.sug}><span>Had interest <b>£{info.sugg.interest}</b></span><span>No interest <b>£{info.sugg.none}</b></span></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** "Live:" and a pill per platform: green where it's up. Tapping one takes it down there, or puts it back up. */
export function PlatformPills({ item, data, onPick }: { item: StockItem; data: StockData; onPick: (platformId: string) => void }) {
  const upOn = new Set(data.up.filter((u) => u.item_id === item.id).map((u) => u.platform_id));
  return (
    <>
      <span className={s.stl}>{item.status === "taken_down" ? "Taken down:" : "Live:"}</span>
      {data.platforms.map((p) => (
        <button key={p.id} className={cx(s.pchip, upOn.has(p.id) && s.on)} title={upOn.has(p.id) ? "Take down from" : "Back up on"} onClick={() => onPick(p.id)}>{p.name}</button>
      ))}
    </>
  );
}

/** Floor and Hold at the bottom of a Live item. */
export function LiveFoot({ item, busy, onStage, onChanged }: { item: StockItem; busy: boolean; onStage: (st: Stage) => void; onChanged: (msg?: string) => void }) {
  const hold = async () => {
    try { await setHold(item, !item.on_hold); onChanged(item.on_hold ? "Off hold" : "On hold"); }
    catch (e: any) { onChanged(e?.message || "Couldn't save it."); }
  };
  return (
    <>
      <span style={{ flex: 1 }} />
      <button className={cx(s.btn, item.stage === "floor" && s.on)} style={{ flex: "0 1 96px" }} disabled={busy} aria-pressed={item.stage === "floor"} onClick={() => onStage("floor")}>Floor</button>
      <button className={cx(s.btn, item.on_hold && s.on)} style={{ flex: "0 1 96px" }} disabled={busy} aria-pressed={item.on_hold} onClick={hold}>Hold</button>
    </>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

/** "Stage 2: what changed?": Price £ [ ]  Title ☐  Cover ☐, then Save (Eryk, 1 Dec). */
export function StageDialog({ item, stage, onClose, onSaved }: { item: StockItem; stage: Stage; onClose: () => void; onSaved: (msg: string) => void }) {
  const [price, setPrice] = useState(item.current_price != null ? String(item.current_price) : "");
  const [title, setTitle] = useState(false);
  const [cover, setCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose);
  const save = async () => {
    if (saving) return;
    const n = parseFloat(price.replace(/[£,\s]/g, ""));
    setSaving(true); setError(null);
    try {
      const np = Number.isFinite(n) && n !== item.current_price ? n : null;
      await setStage(item, stage, np, title, cover);
      const what = [np != null ? gbp(np) : "", title ? "title" : "", cover ? "cover" : ""].filter(Boolean).join(", ");
      onSaved(`${STAGE_NAME[stage]} saved${what ? ` · ${what}` : ""}`);
    } catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={`${STAGE_NAME[stage]}: what changed?`}>
        <ModalHead title={`${STAGE_NAME[stage]}: what changed?`} onClose={onClose} />
        <div className={s.mitem}><span className={s.mname}>{item.name}</span></div>
        <div className={s.sline}>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>Price</span>
          <span className={s.money} style={{ marginLeft: -6 }}><span>£</span><input className={s.inp} inputMode="decimal" aria-label="New price" value={price} onChange={(e) => setPrice(e.target.value)} /></span>
          <button className={s.tick} style={{ flex: "none" }} aria-pressed={title} onClick={() => setTitle(!title)}>Title<span className={s.box} /></button>
          <button className={s.tick} style={{ flex: "none" }} aria-pressed={cover} onClick={() => setCover(!cover)}>Cover<span className={s.box} /></button>
        </div>
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving} onClick={save}>Save</button>
      </div>
    </div>,
    document.body,
  );
}

/** A platform pill tapped: Take down (it's up there) or Reuploaded (it isn't). */
export function PillDialog({ item, data, platformId, onClose, onSaved }: { item: StockItem; data: StockData; platformId: string; onClose: () => void; onSaved: (msg: string, keepOpen?: boolean) => void }) {
  const p = data.platforms.find((x) => x.id === platformId);
  const row = data.up.find((u) => u.item_id === item.id && u.platform_id === platformId), on = !!row;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The listing link (Eryk, 15 Dec; mockup): saves when you leave the box; the arrow opens the listing.
  const [link, setLink] = useState(row?.link ?? ""), [saved, setSaved] = useState(row?.link ?? "");
  const saveLink = async () => {
    if (!row || link.trim() === saved) return;
    setError(null);
    try { const v = cleanLink(link); await setListingLink(row.id, v); setSaved(v ?? ""); setLink(v ?? ""); onSaved(v ? `${p?.name} link saved` : `${p?.name} link removed`, true); }
    catch (e: any) { setError(e?.message || "Couldn't save the link."); }
  };
  // Never been on this site (Eryk, 22 Dec; mockup v109): Uploaded, with the current price and the link.
  const [ever, setEver] = useState<boolean | null>(on ? true : null), [price, setPrice] = useState(item.current_price != null ? String(item.current_price) : "");
  useEffect(() => { if (!on) everOn(item.id, platformId).then(setEver).catch(() => setError("Couldn’t check this site. Close and try again.")); }, [on, item.id, platformId]);
  const fresh = !on && ever === false, pn = parseFloat(price.replace(/[£,\s]/g, ""));
  useEscape(onClose);
  const go = async () => {
    if (saving || (!on && ever === null) || (fresh && !(pn > 0))) return;
    setSaving(true); setError(null);
    try {
      if (on) await takeDown(item, platformId, data);
      else if (fresh) await uploadToSite(item, platformId, pn, cleanLink(link) ?? null);
      else await reupload(item, platformId);
      onSaved(on ? `Taken down from ${p?.name}` : fresh ? `Up on ${p?.name} at ${gbp(pn)}` : `Back up on ${p?.name}`);
    } catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} style={{ zIndex: 100 }} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label={p?.name ?? "Platform"}>
        <ModalHead title={p?.name ?? "Platform"} onClose={onClose} />
        <div className={s.mitem}><span className={s.mono}>{item.code}{item.sku ? ` · ${item.sku}` : ""}</span><span className={s.mname}>{item.name}</span></div>
        {on && (
          <label className={s.fi}><span>Link</span>
            <input className={s.inp} placeholder="Paste the listing link" aria-label={`${p?.name} link`} value={link}
              onChange={(e) => setLink(e.target.value)} onBlur={saveLink} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            {saved && <a className={s.fiLink} href={saved} target="_blank" rel="noopener noreferrer" title="Open listing" aria-label="Open listing"><ExternalLink className="w-4 h-4" /></a>}
          </label>
        )}
        {fresh && (
          <div className={s.g2} style={{ gridTemplateColumns: "124px minmax(0, 1fr)" }}>
            <label className={s.fi}><span>Price £</span><input className={s.inp} inputMode="decimal" aria-label="Price" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
            <label className={s.fi}><span>Link</span><input className={s.inp} placeholder="Paste the listing link" aria-label={`${p?.name} link`} value={link} onChange={(e) => setLink(e.target.value)} /></label>
          </div>
        )}
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} disabled={saving || (!on && ever === null) || (fresh && !(pn > 0))} onClick={go}>{on ? "Take down" : ever ? "Reuploaded" : "Uploaded"}</button>
      </div>
    </div>,
    document.body,
  );
}
