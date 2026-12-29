"use client";

// The Photos stage pop-ups (mockup v129): the one-time "Photo folder" choice, and the photo inbox
// (tick an item's photos, pick the item, Create: into OS Photos/<code> as JPGs).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StockData, photosDone, photosUndone } from "@/lib/stock";
import { FolderState, InboxPhoto, allowFolder, chooseFolder, readInbox, sortGroups, unsortPhoto } from "@/lib/photos";
import { Select } from "@/components/ui/select";
import { ModalHead, cx } from "./ui";
import s from "./stock.module.css";

type Dir = FileSystemDirectoryHandle;

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

/** First time: choose the OS Photos folder. Later, if Arc forgets: one click to allow it again. */
export function PhotoFolderDialog({ folder, onClose, onReady }: {
  folder: FolderState; onClose: () => void; onReady: (dir: Dir) => void;
}) {
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  // A remembered folder: ask the browser itself from this click, so its prompt (with "Allow on every visit") opens in
  // this window. In Dia it otherwise popped up detached and couldn't be clicked (Eryk, 15 Dec). If it says no, the picker.
  useEscape(onClose);
  const go = async () => {
    if (busy) return;
    setError(null); setBusy(true);
    try {
      if (folder.state === "ask" && await allowFolder(folder.dir).catch(() => false)) return onReady(folder.dir);
      onReady(await chooseFolder());
    }
    catch (e: any) {
      if (e?.name === "AbortError") return;
      if (e?.name === "SecurityError") return setError("Press Choose folder again.");
      // A folder window from an earlier click is still open, maybe behind Arc (Eryk, 15 Dec).
      setError(/already active/i.test(e?.message ?? "") ? "A folder window is already open. Close it, then try again." : e?.message || "Couldn't open the folder.");
    }
    finally { setBusy(false); }
  };
  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={onClose} />
      <div className={cx(s.modal, s.gapsm)} role="dialog" aria-modal="true" aria-label="Photo folder">
        <ModalHead title="Photo folder" onClose={onClose} />
        {error && <div className={s.err}>{error}</div>}
        <button className={s.btnw} onClick={go}>Choose folder</button>
      </div>
    </div>,
    document.body,
  );
}

type Tile = { itemId: string; code: string; name: string; photos: { file: string; url: string; was: InboxPhoto }[] };

/**
 * The photo inbox, in the style of Eryk's photo-pipeline (15 Dec; mockup): one grid of the photos loose in OS Photos.
 * Tick an item's photos, pick the item in the bar, Create: they're saved into OS Photos/<code> straight away and become
 * that item's tile at the front. Open a tile to take a photo back out, or add more. Opened from an item, it's picked already.
 */
export function PhotoInbox({ dir, data, preItemId, onClose, onSorted }: {
  dir: Dir; data: StockData; preItemId?: string; onClose: () => void; onSorted: (msg: string) => void;
}) {
  const [loose, setLoose] = useState<InboxPhoto[] | null>(null);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [itemId, setItemId] = useState(preItemId ?? "");
  const [open, setOpen] = useState<number | null>(null);     // the tile being looked at
  const [adding, setAdding] = useState<number | null>(null); // ticking more photos for this tile
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  // Closing after saving anything refreshes the list (the items moved on to Generate).
  const close = () => (tiles.length ? onSorted(`Photos saved for ${tiles.length} item${tiles.length === 1 ? "" : "s"}`) : onClose());
  useEscape(close);

  useEffect(() => {
    let alive = true;
    readInbox(dir, (d, t) => alive && setProgress([d, t]))
      .then((p) => { if (alive) { urls.current.push(...p.map((x) => x.url)); setLoose(p); } })
      .catch((e) => alive && setError(e?.message || "Couldn't read OS Photos."));
    return () => { alive = false; };
  }, [dir]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const used = new Set(tiles.map((t) => t.itemId));
  const waiting = data.items.filter((i) => i.status === "photos" && !used.has(i.id))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const toggle = (name: string) => setSel((x) => { const n = new Set(x); n.has(name) ? n.delete(name) : n.add(name); return n; });
  const run = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await job(); } catch (e: any) { setError(e?.message || "Couldn't save the photos."); }
    finally { setBusy(false); }
  };

  // Create (or Add to a tile): save the ticked photos into the item's folder now.
  const save = (t: { itemId: string; code: string; name: string }, into: number | null) => run(async () => {
    const picked = (loose ?? []).filter((p) => sel.has(p.name));
    const [names] = await sortGroups(dir, [{ folder: t.code, photos: picked }]);
    if (into === null) await photosDone([t.itemId]);
    const added = picked.map((p, i) => ({ file: names[i], url: p.url, was: p }));
    setLoose((l) => (l ?? []).filter((p) => !sel.has(p.name)));
    setTiles((ts) => into === null ? [...ts, { ...t, photos: added }] : ts.map((x, i) => (i === into ? { ...x, photos: [...x.photos, ...added] } : x)));
    setSel(new Set());
    if (into === null) setItemId(""); else { setAdding(null); setOpen(into); }
  });
  const create = () => { const it = data.items.find((i) => i.id === itemId); if (it && sel.size) save({ itemId: it.id, code: it.code, name: it.name }, null); };

  // Take a photo back out of a tile: back loose into OS Photos. The last one out sends the item back to Photos.
  const takeOut = (ti: number, file: string) => run(async () => {
    const t = tiles[ti], ph = t.photos.find((p) => p.file === file)!;
    const name = await unsortPhoto(dir, t.code, file, ph.was.name);
    const left = t.photos.filter((p) => p.file !== file);
    if (!left.length) await photosUndone(t.itemId);
    setLoose((l) => [...(l ?? []), { ...ph.was, name }].sort((a, b) => a.taken - b.taken || a.name.localeCompare(b.name)));
    setTiles((ts) => (left.length ? ts.map((x, i) => (i === ti ? { ...x, photos: left } : x)) : ts.filter((_, i) => i !== ti)));
    if (!left.length) setOpen(null);
  });

  const tile = open !== null ? tiles[open] : null, add = adding !== null ? tiles[adding] : null;
  const n = sel.size, count = loose?.length ?? 0;
  const title = tile ? `${tile.code} · ${tile.name}` : add ? `Add photos to ${add.code}` : `Photo inbox${loose ? ` · ${count} photo${count === 1 ? "" : "s"}` : ""}`;

  return createPortal(
    <div className={s.root}>
      <div className={s.scrim} onClick={close} />
      <div className={cx(s.modal, s.gapsm, s.wide, s.chkm)} role="dialog" aria-modal="true" aria-label="Photo inbox">
        <ModalHead title={title} onClose={close} />
        {tile ? (<>
          <div className={s.lrow}>
            <span className={s.lbl}>{tile.photos.length} photo{tile.photos.length === 1 ? "" : "s"}</span>
            <button className={cx(s.btn, s.sm)} onClick={() => setOpen(null)}>Back</button>
          </div>
          <div className={s.fill}>
            <div className={cx(s.pgrid, s.five)}>
              {tile.photos.map((p) => (
                <span key={p.file} className={s.pimg}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" />
                  <button className={s.ibx} disabled={busy} onClick={() => takeOut(open!, p.file)} aria-label={`Take ${p.file} out`}>✕</button>
                </span>
              ))}
            </div>
          </div>
          {error && <div className={s.err}>{error}</div>}
          <button className={s.btnw} disabled={!count || busy} onClick={() => { setSel(new Set()); setAdding(open); setOpen(null); }}>Add photos</button>
        </>) : (<>
          <div className={s.fill}>
            {!loose ? (
              <div className={s.center} style={{ height: "100%" }}><span className={s.sub}>{progress[1] ? `Reading photos · ${progress[0]} of ${progress[1]}` : "Reading photos"}</span></div>
            ) : (
              <div className={cx(s.pgrid, s.five)}>
                {!add && tiles.map((t, i) => (
                  <button key={t.itemId} className={cx(s.pimg, s.ibt)} onClick={() => setOpen(i)} aria-label={`${t.code}, ${t.photos.length} photos`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={t.photos[0].url} alt="" />
                    <span className={s.ibc}>{t.photos.length}</span>
                    <span className={s.ibn}><b>{t.code}</b><span>{t.name}</span></span>
                  </button>
                ))}
                {loose.map((p) => {
                  const on = sel.has(p.name);
                  return (
                    <button key={p.name} className={cx(s.pimg, s.ibp, on ? s.ibOn : n > 0 && s.ibDim)} aria-pressed={on} aria-label={p.name} onClick={() => toggle(p.name)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt="" /><span className={s.ibk} />
                    </button>
                  );
                })}
              </div>
            )}
            {loose && !count && <div className={s.center} style={{ padding: "40px 0" }}><span className={s.sub}>No photos to sort</span></div>}
          </div>
          {error && <div className={s.err}>{error}</div>}
          <div className={s.ibbar}>
            {add ? <button className={s.btn} disabled={busy} onClick={() => { setSel(new Set()); setAdding(null); }}>Cancel</button>
              : <Select value={itemId} onChange={setItemId} placeholder="Which item?" aria-label="Which item?" className={s.inp}
                  options={waiting.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}` }))} />}
            <button className={s.btnw} disabled={!n || busy || (!add && !itemId)}
              onClick={() => (add ? save(add, adding) : create())}>{add ? `Add to ${add.code}` : "Create"}</button>
          </div>
        </>)}
      </div>
    </div>,
    document.body,
  );
}
