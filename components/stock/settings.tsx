"use client";

// Stock settings (mockup v66–71, Eryk 10 Dec): one window. Four groups open like an accordion; each row opens a page
// inside the same window, with a back arrow instead of X. Only Settings itself has the X.
//   Listings: AI model, a prompt per platform (writing style + the listing format with {placeholders})
//   Selling: platforms, stage timings, price suggestions, floor markup
//   Items: measurement lists per category
//   Buying: sources (Imported = proxies, Wholesale = sellers; a source with batches can't be removed)
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, ChevronLeft, ChevronDown, Plus, Sparkles, Tag, Ruler, Package } from "lucide-react";
import {
  StockData, StockSource, StockPlatform, StageTimings, PriceSuggestions, saveSources, saveSetting, savePlatformPrompt,
  addPlatform, removePlatform, saveMeasurements, SOURCE_COLOURS,
} from "@/lib/stock";
import { LISTING_MODELS } from "@/lib/listing-models";
import { DEFAULT_STYLE } from "@/lib/listing-ai";
import { formatFor, LISTING_COPIES, PLACEHOLDERS } from "@/lib/listing-templates";
import { ModalHead, cx, cvar } from "./ui";
import s from "./stock.module.css";

type Kind = StockSource["kind"];
const KIND_LABEL: Record<Kind, string> = { imported: "Imported", wholesale: "Wholesale" };
type Pg = { k: "prompt"; p: StockPlatform } | { k: "platforms" } | { k: "timings" } | { k: "sugg" } | { k: "floor" } | { k: "meas" } | { k: "meas1"; id: string } | { k: "sources"; kind: Kind };
type Saved = (msg: string) => void;

/** A page inside Settings: back arrow on the left, same size as Settings. */
function Page({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className={cx(s.modal, s.setm, s.gapsm)} role="dialog" aria-modal="true" aria-label={title}>
      <div className={cx(s.mh, s.mhb)}>
        <button className={s.x} onClick={onBack} aria-label="Back" title="Back"><ChevronLeft className="w-4 h-4" /></button>
        <span className={s.lbl}>{title}</span>
      </div>
      {children}
    </div>
  );
}

export function SettingsDialog({ data, onClose, onSaved }: { data: StockData; onClose: () => void; onSaved: Saved }) {
  const [stack, setStack] = useState<Pg[]>([]);
  const [cat, setCat] = useState<string | null>(null);
  const pg = stack[stack.length - 1];
  const back = () => setStack((x) => x.slice(0, -1));
  const open = (p: Pg) => setStack((x) => [...x, p]);
  const savedBack: Saved = (msg) => { onSaved(msg); back(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") (stack.length ? back() : onClose()); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stack.length, onClose]);

  const st = data.settings, pct = (n: number) => `${Math.round(n * 100)}%`;
  const names = (k: Kind) => st.sources.filter((x) => x.kind === k).map((x) => x.name).join(", ") || "None";
  const row = (a: string, b: string, go: () => void) => (
    <button key={a} className={s.srow} onClick={go}><span>{a}</span><span className={s.sv}>{b} ›</span></button>
  );
  const groups: [string, string, React.ReactNode, string, React.ReactNode][] = [
    ["listings", "Listings", <Sparkles key="i" />, "AI model, prompts", <>
      <ModelRow data={data} onSaved={onSaved} />
      <span className={cx(s.lbl, s.sgl)}>Prompts</span>
      {data.platforms.map((p) => row(p.name, data.platforms.some((x) => x.name === LISTING_COPIES[p.name]) ? `Same as ${LISTING_COPIES[p.name]}` : p.prompt || DEFAULT_STYLE[p.name] ? "" : "Not set", () => open({ k: "prompt", p })))}
    </>],
    ["selling", "Selling", <Tag key="i" />, "Platforms, pricing", <>
      {row("Platforms", data.platforms.map((p) => p.name).join(", "), () => open({ k: "platforms" }))}
      {row("Stage timings", `${st.timings.start_days} days start`, () => open({ k: "timings" }))}
      {row("Price suggestions", "Had interest · No interest", () => open({ k: "sugg" }))}
      {row("Floor markup", pct(st.floorMarkup), () => open({ k: "floor" }))}
    </>],
    ["items", "Items", <Ruler key="i" />, "Measurements", <>
      {row("Measurement lists", `${data.categories.filter((c) => c.active).length} types`, () => open({ k: "meas" }))}
    </>],
    ["buying", "Buying", <Package key="i" />, "Sources", <>
      {(["imported", "wholesale"] as Kind[]).map((k) => row(KIND_LABEL[k], names(k), () => open({ k: "sources", kind: k })))}
    </>],
  ];

  let body: React.ReactNode;
  if (!pg) body = (
    <div className={cx(s.modal, s.setm, s.gapsm)} role="dialog" aria-modal="true" aria-label="Stock settings">
      <ModalHead title="Stock settings" onClose={onClose} />
      <div className={cx(s.scats, s.fill)}>
        {groups.map(([k, name, ic, sum, inner]) => {
          const on = cat === k;
          return (
            <div key={k} className={cx(s.scat, on && s.on)}>
              <button className={s.shead2} aria-expanded={on} onClick={() => setCat(on ? null : k)}>
                <span className={s.sic}>{ic}</span><span className={s.sname}>{name}</span>
                <span className={s.ssum}>{on ? "" : sum}</span><ChevronDown className={cx(s.chev, on && s.up)} />
              </button>
              {on && <div className={s.sgbody}>{inner}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
  else if (pg.k === "prompt") body = <PromptPage p={pg.p} onBack={back} onSaved={savedBack} />;
  else if (pg.k === "platforms") body = <PlatformsPage data={data} onBack={back} onSaved={onSaved} />;
  else if (pg.k === "timings") body = <TimingsPage t={st.timings} onBack={back} onSaved={savedBack} />;
  else if (pg.k === "sugg") body = <SuggPage v={st.suggestions} onBack={back} onSaved={savedBack} />;
  else if (pg.k === "floor") body = <FloorPage v={st.floorMarkup} onBack={back} onSaved={savedBack} />;
  else if (pg.k === "meas") body = (
    <Page title="Measurement lists" onBack={back}>
      <div className={s.fill}>{data.categories.filter((c) => c.active).map((c) => row(c.name, c.measurements.join(", ") || "None", () => open({ k: "meas1", id: c.id })))}</div>
    </Page>
  );
  else if (pg.k === "meas1") { const c = data.categories.find((x) => x.id === pg.id)!;
    body = <ListPage title={c.name} what="measurement" list={c.measurements} onBack={back}
      onSave={async (next, msg) => { await saveMeasurements(c.id, next); onSaved(msg); }} />; }
  else body = <SourcesPage kind={pg.kind} data={data} onBack={back} onSaved={onSaved} />;

  return createPortal(<div className={s.root}><div className={s.scrim} onClick={onClose} />{body}</div>, document.body);
}

/** AI model: a dropdown row; picking one saves it. */
function ModelRow({ data, onSaved }: { data: StockData; onSaved: Saved }) {
  const [open, setOpen] = useState(false);
  const cur = LISTING_MODELS.find((m) => m.id === data.settings.aiModel);
  return (
    <div className={s.dd}>
      <button className={s.srow} aria-haspopup="listbox" onClick={() => setOpen(!open)}><span>AI model</span><span className={s.sv}>{cur?.label ?? data.settings.aiModel} ›</span></button>
      {open && (
        <div className={s.ddm} role="listbox" style={{ position: "absolute", right: 0, top: "100%" }}>
          {LISTING_MODELS.map((m) => (
            <button key={m.id} type="button" role="option" aria-selected={m.id === cur?.id}
              onClick={async () => { setOpen(false); if (m.id !== cur?.id) { await saveSetting("ai_model", m.id); onSaved(`AI model: ${m.label}`); } }}>{m.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function useSave(onSaved: Saved) {
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>, msg: string) => {
    setSaving(true); setError(null);
    try { await fn(); setSaving(false); onSaved(msg); } catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  return { saving, error, run };
}

function PromptPage({ p, onBack, onSaved }: { p: StockPlatform; onBack: () => void; onSaved: Saved }) {
  const [style, setStyle] = useState(p.prompt ?? DEFAULT_STYLE[p.name] ?? "");
  const [fmt, setFmt] = useState(formatFor(p.name, p.template?.format));
  const { saving, error, run } = useSave(onSaved);
  // Saved only when changed from the built-in one, so later improvements to it still reach this platform.
  const save = () => run(() => savePlatformPrompt(p.id, style === DEFAULT_STYLE[p.name] ? "" : style, fmt === formatFor(p.name) ? "" : fmt), `${p.name} prompt saved`);
  return (
    <Page title={`${p.name} prompt`} onBack={onBack}>
      <div className={cx(s.fill, s.pgcol)}>
        <span className={s.lbl}>Writing style</span>
        <textarea className={cx(s.inp, s.ledit)} rows={6} aria-label={`${p.name} writing style`} placeholder={`What the AI should write for ${p.name}`} value={style} onChange={(e) => setStyle(e.target.value)} />
        <span className={s.lbl}>Format</span>
        <FormatBox label={`${p.name} format`} value={fmt} onChange={setFmt} />
      </div>
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btnw, s.pgend)} disabled={saving} onClick={save}>Save</button>
    </Page>
  );
}

// Format box (mockup v72): each {placeholder} shows as a pill with just its word; typing {word} turns into one.
const PHRE = new RegExp(`\\{(${PLACEHOLDERS.join("|")})\\}`, "g");
const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (t: string) => escHtml(t).replace(PHRE, (_, k) => `<span class="${s.tok}" contenteditable="false" data-ph="${k}">${k}</span>`);
function toText(el: Node): string {
  let out = "";
  el.childNodes.forEach((n) => {
    if (n.nodeType === 3) out += n.textContent;
    else if ((n as HTMLElement).dataset?.ph) out += `{${(n as HTMLElement).dataset.ph}}`;
    else if (n.nodeName === "BR") out += "\n";
    else out += (n.nodeName === "DIV" && out ? "\n" : "") + toText(n);
  });
  return out;
}
function FormatBox({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) ref.current.innerHTML = toHtml(value); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onInput = () => {
    const el = ref.current!; let t = toText(el);
    PHRE.lastIndex = 0;
    if (PHRE.test(t)) {
      // Turn the typed {word} into a pill and keep the cursor just after it.
      const M = "\u2063", sel = getSelection();
      if (sel && sel.rangeCount) sel.getRangeAt(0).insertNode(document.createTextNode(M));
      el.innerHTML = toHtml(toText(el));
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let nd: Node | null;
      while ((nd = w.nextNode())) {
        const i = nd.textContent!.indexOf(M);
        if (i >= 0) { nd.textContent = nd.textContent!.replace(M, ""); const r = document.createRange(); r.setStart(nd, i); r.collapse(true); sel?.removeAllRanges(); sel?.addRange(r); break; }
      }
      t = toText(el);
    }
    PHRE.lastIndex = 0;
    onChange(t);
  };
  return <div ref={ref} className={cx(s.inp, s.ledit, s.pfe)} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} onInput={onInput} />;
}

function PlatformsPage({ data, onBack, onSaved }: { data: StockData; onBack: () => void; onSaved: Saved }) {
  const [name, setName] = useState("");
  const { saving, error, run } = useSave(onSaved);
  const v = name.trim(), taken = data.platforms.some((p) => p.name.toLowerCase() === v.toLowerCase());
  const add = () => v && !taken && !saving && run(async () => { await addPlatform(v); setName(""); }, `${v} added`);
  return (
    <Page title="Platforms" onBack={onBack}>
      <div className={s.fill}>
        {data.platforms.map((p) => (
          <div key={p.id} className={s.plrow}><span>{p.name}</span>
            <button className={s.x} disabled={saving} aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`} onClick={() => run(() => removePlatform(p.id), `${p.name} removed`)}><X className="w-4 h-4" /></button>
          </div>
        ))}
      </div>
      {error && <div className={s.err}>{error}</div>}
      <div className={cx(s.pladd, s.pgend)}>
        <input className={s.inp} placeholder="New platform" aria-label="New platform" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button className={s.addbtn} disabled={!v || taken || saving} onClick={add} aria-label="Add platform" title="Add platform"><Plus className="w-4 h-4" /></button>
      </div>
    </Page>
  );
}

/** Rows of numbers with a unit, like Stage timings. */
function NumRows({ rows, vals, set, unit }: { rows: [string, string, string][]; vals: Record<string, string>; set: (k: string, v: string) => void; unit: (k: string) => string }) {
  return (
    <div className={cx(s.tml, s.fill)}>
      {rows.map(([k, a, b]) => (
        <div key={k} className={s.tmr}>
          <span>{a}<small>{b}</small></span>
          <span className={s.tmw}><input className={cx(s.inp, s.tmi)} inputMode="decimal" aria-label={`${a} ${b}`} value={vals[k]} onChange={(e) => set(k, e.target.value)} /><span className={s.tms}>{unit(k)}</span></span>
        </div>
      ))}
    </div>
  );
}
const num = (x: string) => { const n = Number(x.replace("½", ".5").replace(",", ".")); return Number.isFinite(n) && n >= 0 && x.trim() !== "" ? n : null; };

function TimingsPage({ t, onBack, onSaved }: { t: StageTimings; onBack: () => void; onSaved: Saved }) {
  const rows: [keyof StageTimings, string, string][] = [["start_days", "Days to sell", "until a category has its own"], ["stage1", "Stage 1", "after listing"], ["stage2", "Stage 2", "after Stage 1"],
    ["stage3", "Stage 3", "after Stage 2"], ["checkin", "Check-in", "after Stage 3"], ["floor_check", "Floor check", "after the last step"]];
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(rows.map(([k]) => [k, String(t[k])])));
  const { saving, error, run } = useSave(onSaved);
  const parsed = Object.fromEntries(rows.map(([k]) => [k, num(v[k])])) as Record<string, number | null>;
  const ok = Object.values(parsed).every((x) => x != null) && parsed.start_days! > 0;
  return (
    <Page title="Stage timings" onBack={onBack}>
      <NumRows rows={rows} vals={v} set={(k, x) => setV({ ...v, [k]: x })} unit={(k) => (k === "start_days" ? "days" : "×")} />
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btnw, s.pgend)} disabled={!ok || saving} onClick={() => run(() => saveSetting("stage_timings", parsed), "Stage timings saved")}>Save</button>
    </Page>
  );
}

function SuggPage({ v: init, onBack, onSaved }: { v: PriceSuggestions; onBack: () => void; onSaved: Saved }) {
  const rows: [keyof PriceSuggestions, string, string][] = [["s2_interest", "Stage 2", "had interest"], ["s2_none", "Stage 2", "no interest"], ["s3_interest", "Stage 3", "had interest"], ["s3_none", "Stage 3", "no interest"]];
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(rows.map(([k]) => [k, String(Math.round(init[k] * 100))])));
  const { saving, error, run } = useSave(onSaved);
  const parsed = Object.fromEntries(rows.map(([k]) => [k, num(v[k])]));
  const ok = Object.values(parsed).every((x) => x != null && x <= 100);
  const save = () => run(() => saveSetting("price_suggestions", Object.fromEntries(rows.map(([k]) => [k, parsed[k]! / 100]))), "Price suggestions saved");
  return (
    <Page title="Price suggestions" onBack={onBack}>
      <NumRows rows={rows} vals={v} set={(k, x) => setV({ ...v, [k]: x })} unit={() => "%"} />
      <span className={s.phint}>How far each step drops the price, from the listed price towards the floor. 100% = the floor.</span>
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btnw, s.pgend)} disabled={!ok || saving} onClick={save}>Save</button>
    </Page>
  );
}

function FloorPage({ v: init, onBack, onSaved }: { v: number; onBack: () => void; onSaved: Saved }) {
  const [v, setV] = useState<Record<string, string>>({ m: String(Math.round(init * 100)) });
  const { saving, error, run } = useSave(onSaved);
  const n = num(v.m);
  return (
    <Page title="Floor markup" onBack={onBack}>
      <NumRows rows={[["m", "Markup", "on top of what an item cost"]]} vals={v} set={(_, x) => setV({ m: x })} unit={() => "%"} />
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btnw, s.pgend)} disabled={n == null || saving} onClick={() => run(() => saveSetting("floor_markup", n! / 100), "Floor markup saved")}>Save</button>
    </Page>
  );
}

/** A list you add to and remove from, saved on each change (like Platforms). */
function ListPage({ title, what, list, onBack, onSave }: { title: string; what: string; list: string[]; onBack: () => void; onSave: (next: string[], msg: string) => Promise<void> }) {
  const [items, setItems] = useState(list), [v, setVal] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const t = v.trim(), taken = items.some((x) => x.toLowerCase() === t.toLowerCase());
  const save = async (next: string[], msg: string) => {
    setSaving(true); setError(null);
    try { await onSave(next, msg); setItems(next); setVal(""); } catch (e: any) { setError(e?.message || "Couldn't save it."); }
    setSaving(false);
  };
  return (
    <Page title={title} onBack={onBack}>
      <div className={s.fill}>
        {items.length ? items.map((x, i) => (
          <div key={x} className={s.plrow}><span>{x}</span>
            <button className={s.x} disabled={saving} aria-label={`Remove ${x}`} title={`Remove ${x}`} onClick={() => save(items.filter((_, j) => j !== i), `${x} removed`)}><X className="w-4 h-4" /></button>
          </div>
        )) : <div className={s.plrow}><span className={s.sub}>None</span></div>}
      </div>
      {error && <div className={s.err}>{error}</div>}
      <div className={cx(s.pladd, s.pgend)}>
        <input className={s.inp} placeholder={`New ${what}`} aria-label={`New ${what}`} value={v} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && t && !taken && save([...items, t], `${t} added`)} />
        <button className={s.addbtn} disabled={!t || taken || saving} onClick={() => save([...items, t], `${t} added`)} aria-label={`Add ${what}`} title={`Add ${what}`}><Plus className="w-4 h-4" /></button>
      </div>
    </Page>
  );
}

function SourcesPage({ kind, data, onBack, onSaved }: { kind: Kind; data: StockData; onBack: () => void; onSaved: (msg: string) => void }) {
  const all = data.settings.sources, list = all.filter((x) => x.kind === kind);
  // The list, and Add source opens its own small form (Eryk, 30 Nov: redone).
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: "", code: "", currency: "" });
  const [where, setWhere] = useState<StockSource["where"]>(kind === "wholesale" ? "Seller" : "Marketplace");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = f.name.trim(), code = f.code.trim().toUpperCase(), currency = f.currency.trim();
  const taken = all.some((x) => x.name.toLowerCase() === name.toLowerCase() || x.code === code);
  // Add waits until it's filled in properly, so no message pushes the pop-up taller.
  const ok = !!name && /^[A-Z]{1,4}$/.test(code) && !!currency && !taken;
  const hasBatches = (n: string) => data.batches.some((b) => b.proxy === n);

  const save = async (next: StockSource[], msg: string) => {
    setSaving(true); setError(null);
    try { await saveSources(next); setSaving(false); setAdding(false); setF({ name: "", code: "", currency: "" }); onSaved(msg); }
    catch (e: any) { setError(e?.message || "Couldn't save it."); setSaving(false); }
  };
  const add = () => ok && !saving && save([...all, { name, kind, code, currency, where, colour: SOURCE_COLOURS[all.length % SOURCE_COLOURS.length], options: [] }], `${name} added`);

  if (adding) return (
    <Page title={`Add ${kind} source`} onBack={() => setAdding(false)}>
      <div className={s.g2}>
        <label className={s.fo}><span>Name</span><input className={s.inp} aria-label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className={s.fo}><span>ID code</span><input className={s.inp} aria-label="ID code" maxLength={4} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
      </div>
      <div className={s.g2}>
        <label className={s.fo}><span>Currency</span><input className={s.inp} aria-label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label>
        <div className={s.fo}>
          <span>Bought from</span>
          <div className={s.seg} role="radiogroup" aria-label="Bought from">
            {(["Marketplace", "Seller"] as const).map((o) => (
              <button key={o} type="button" role="radio" aria-checked={o === where} className={o === where ? s.on : undefined} onClick={() => setWhere(o)}>{o}</button>
            ))}
          </div>
        </div>
      </div>
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btnw, s.pgend)} disabled={!ok || saving} onClick={add}>Add</button>
    </Page>
  );

  return (
    <Page title={`${KIND_LABEL[kind]} sources`} onBack={onBack}>
      <div className={s.fill}>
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
      {error && <div className={s.err}>{error}</div>}
      <button className={cx(s.btn, s.pgend)} onClick={() => setAdding(true)}>Add source</button>
    </Page>
  );
}
