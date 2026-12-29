// The Photos stage (Eryk, 26 Nov; mockup v129). The app runs in Arc (Chromium) and works directly in the
// OS Photos folder on the Mac (Desktop/OS Photos): photos are dropped loose into OS Photos, grouped by
// when they were taken, and sorted into OS Photos/<item code> as JPGs. Nothing is uploaded anywhere.
// No Inbox folder (Eryk, 15 Dec): any photo loose in OS Photos is unsorted; the item folders are skipped.
// Browser only. The folder is chosen once and remembered (IndexedDB); Arc may ask to allow it again.

type Dir = FileSystemDirectoryHandle;
type Perm = "granted" | "denied" | "prompt";
const PERM = { mode: "readwrite" } as const;

// ---------- remembering the folder ----------

const DB = "os-stock", STORE = "kv", KEY = "photo-dir";
function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = run(open.result.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    };
  });
}

export type FolderState = { state: "none" } | { state: "ask"; dir: Dir } | { state: "ok"; dir: Dir };

/** Where we stand with the OS Photos folder: never chosen, chosen but Arc wants an OK, or ready. */
export async function photoFolder(): Promise<FolderState> {
  const dir = await idb<Dir | undefined>("readonly", (s) => s.get(KEY)).catch(() => undefined);
  if (!dir) return { state: "none" };
  const p: Perm = await (dir as any).queryPermission(PERM);
  if (p !== "granted") return { state: "ask", dir };
  // The folder was moved or renamed (Eryk moved it to the Desktop, 15 Dec): ask for it again instead of failing later.
  try { await (dir as any).values().next(); }
  catch (e: any) { if (e?.name === "NotFoundError") return { state: "none" }; throw e; }
  return { state: "ok", dir };
}

/** First time: pick OS Photos (must be called from a click). */
export async function chooseFolder(): Promise<Dir> {
  const dir: Dir = await (window as any).showDirectoryPicker({ id: "os-photos", mode: "readwrite" });
  await idb("readwrite", (s) => s.put(dir, KEY));
  return dir;
}

/** Later: Arc asks for an OK again (must be called from a click). */
export async function allowFolder(dir: Dir): Promise<boolean> {
  return (await (dir as any).requestPermission(PERM)) === "granted";
}

export const photosSupported = () => typeof window !== "undefined" && "showDirectoryPicker" in window;

// ---------- reading the unsorted photos ----------

export interface InboxPhoto {
  name: string;   // file name, loose in OS Photos
  taken: number;  // when it was taken (ms), from the photo itself, else the file date
  jpg: Blob;      // what gets saved: HEIC, PNG and WebP converted to JPG (quality 95%), JPGs as they are
  url: string;    // for showing it
}

const IMAGE = /\.(heic|heif|jpe?g|png|webp)$/i;
const isHeicName = (n: string) => /\.(heic|heif)$/i.test(n);
const isJpgName = (n: string) => /\.jpe?g$/i.test(n);

/** PNG / WebP → a real JPG (95%), since every photo is saved as <code>-NN.jpg. */
async function toJpg(f: File): Promise<Blob> {
  const img = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // transparent parts become white, not black
  g.drawImage(img, 0, 0);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error(`Couldn't convert ${f.name}`))), "image/jpeg", 0.95));
}

/** Reads every photo loose in OS Photos (not the item folders), oldest first. `onProgress` gets (done, total). */
export async function readInbox(dir: Dir, onProgress?: (done: number, total: number) => void): Promise<InboxPhoto[]> {
  const files: File[] = [];
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind === "file" && IMAGE.test(name) && !name.startsWith(".")) files.push(await (h as FileSystemFileHandle).getFile());
  }
  const [{ heicTo }, exifr] = await Promise.all([import("heic-to/next"), import("exifr")]);
  const out: InboxPhoto[] = [];
  let done = 0;
  onProgress?.(0, files.length);
  for (const f of files) {
    let taken = f.lastModified;
    try {
      const meta = await exifr.parse(f, { pick: ["DateTimeOriginal", "CreateDate"] });
      const d = meta?.DateTimeOriginal ?? meta?.CreateDate;
      if (d instanceof Date && !isNaN(d.getTime())) taken = d.getTime();
    } catch { /* keep the file date */ }
    const jpg = isHeicName(f.name) ? await heicTo({ blob: f, type: "image/jpeg", quality: 0.95 }) : isJpgName(f.name) ? f : await toJpg(f);
    out.push({ name: f.name, taken, jpg, url: URL.createObjectURL(jpg) });
    onProgress?.(++done, files.length);
  }
  return out.sort((a, b) => a.taken - b.taken || a.name.localeCompare(b.name));
}

/** Photos taken close together belong to one item: a gap of more than `gapMin` minutes starts a new group. */
export function groupByTime(photos: InboxPhoto[], gapMin = 3): InboxPhoto[][] {
  const groups: InboxPhoto[][] = [];
  for (const p of photos) {
    const last = groups[groups.length - 1];
    if (last && p.taken - last[last.length - 1].taken <= gapMin * 60_000) last.push(p);
    else groups.push([p]);
  }
  return groups;
}

// ---------- sorting into item folders ----------

/** Saves each group into OS Photos/<folder> as <folder>-01.jpg, -02.jpg… (after the highest number already there), then
 *  removes the loose originals. Returns the file names written, per group. */
export async function sortGroups(dir: Dir, groups: { folder: string; photos: InboxPhoto[] }[]): Promise<string[][]> {
  const written: string[][] = [];
  for (const g of groups) {
    const itemDir = await dir.getDirectoryHandle(g.folder, { create: true });
    let n = 0; // next number after the highest, so a photo taken out never leaves a gap that gets overwritten
    for await (const [name] of (itemDir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
      const m = name.match(/-(\d+)\.jpe?g$/i);
      if (m) n = Math.max(n, +m[1]);
    }
    const names: string[] = [];
    for (const p of g.photos) {
      const name = `${g.folder}-${String(++n).padStart(2, "0")}.jpg`;
      const file = await itemDir.getFileHandle(name, { create: true });
      const w = await (file as any).createWritable();
      await w.write(p.jpg);
      await w.close();
      await dir.removeEntry(p.name);
      names.push(name);
    }
    written.push(names);
  }
  return written;
}

/** Takes one photo back out of an item's folder: it goes back loose into OS Photos (as a JPG) and leaves the folder.
 *  Returns its new loose name. */
export async function unsortPhoto(dir: Dir, folder: string, file: string, wasName: string): Promise<string> {
  const itemDir = await dir.getDirectoryHandle(folder);
  const blob = await (await itemDir.getFileHandle(file)).getFile();
  const base = wasName.replace(/\.[^.]+$/, "");
  let name = `${base}.jpg`;
  for (let i = 2; await dir.getFileHandle(name).then(() => true, () => false); i++) name = `${base}-${i}.jpg`;
  const w = await (await dir.getFileHandle(name, { create: true }) as any).createWritable();
  await w.write(blob);
  await w.close();
  await itemDir.removeEntry(file);
  return name;
}

// ---------- an item's folder: its code, then its SKU (Eryk, 15 Dec) ----------

type FolderItem = { code: string; sku: string | null };

/** Once Generate gives the item its SKU, OS Photos/<code> becomes OS Photos/<sku>. Renames the folder if the browser
 *  can, else copies the photos across and removes the old folder. Does nothing if there's no <code> folder. */
export async function folderToSku(dir: Dir, code: string, sku: string | null) {
  if (!sku || sku === code) return;
  const from = await dir.getDirectoryHandle(code).catch(() => null);
  if (!from) return;
  const taken = await dir.getDirectoryHandle(sku).then(() => true, () => false);
  if (!taken && typeof (from as any).move === "function") {
    try { await (from as any).move(sku); return; } catch { /* not supported for folders here: copy instead */ }
  }
  const to = await dir.getDirectoryHandle(sku, { create: true });
  for await (const [name, h] of (from as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== "file" || name.startsWith(".")) continue;
    const w = await ((await to.getFileHandle(name, { create: true })) as any).createWritable();
    await w.write(await (h as FileSystemFileHandle).getFile());
    await w.close();
  }
  await dir.removeEntry(code, { recursive: true });
}

/** The item's photo folder: OS Photos/<sku> once it has a SKU, else OS Photos/<code>. An item that has a SKU but
 *  still has a <code> folder gets it renamed now. Null if there's no folder. */
export async function itemFolder(dir: Dir, it: FolderItem): Promise<Dir | null> {
  if (it.sku) {
    await folderToSku(dir, it.code, it.sku).catch(() => { /* leave it under the code; still found below */ });
    const bySku = await dir.getDirectoryHandle(it.sku).catch(() => null);
    if (bySku) return bySku;
  }
  return dir.getDirectoryHandle(it.code).catch(() => null);
}

/** The JPGs in an item's folder, in order (for its Photos tab). Empty if the folder isn't there. */
export async function itemPhotos(dir: Dir, it: FolderItem): Promise<{ name: string; url: string }[]> {
  const itemDir = await itemFolder(dir, it);
  if (!itemDir) return [];
  const out: { name: string; url: string }[] = [];
  for await (const [name, h] of (itemDir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind === "file" && /\.(jpe?g|png)$/i.test(name)) out.push({ name, url: URL.createObjectURL(await (h as FileSystemFileHandle).getFile()) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
