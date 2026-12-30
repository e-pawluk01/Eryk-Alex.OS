import { NextResponse } from 'next/server';
// Server-only: writes listings past RLS with the service role, after checking who's asking.
import { supabaseAdmin } from '@/lib/supabase-admin';
import { generateDepopContent, generateVintedContent, generateGenericContent } from '@/lib/listing-ai';
import { fillFormat, formatFor, LISTING_COPIES } from '@/lib/listing-templates';
import { isListingModelId, LISTING_MODELS } from '@/lib/listing-models';

// Generate (Eryk, 30 Nov; mockup v24–29): one item's listings, written by the AI from the photos ticked
// "for the AI" (sent from the browser, which reads them from OS Photos) and the item's details.
//   POST multipart: itemId, photos (files), only (optional, repeatable: platform names to redo — Regenerate)
// Each platform gets a stock_listings row (title + description); a platform that errors is saved as failed.
// The SKU is given the first time anything is written. Nothing failed → the item moves to Upload.

export const maxDuration = 300;

const ALLOWED = ['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com'];
// Platforms with a built-in writer (lib/listing-ai.ts). Any other platform is written once it has a prompt in Settings.
const WRITERS = ['Vinted', 'Depop'] as const;

export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const { data: user } = await supabaseAdmin.auth.getUser(token);
  if (!user?.user?.email || !ALLOWED.includes(user.user.email)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const form = await request.formData();
  const itemId = String(form.get('itemId') || '');
  const only = form.getAll('only').map(String);
  const files = form.getAll('photos').filter((p): p is File => p instanceof File);
  if (!itemId) return NextResponse.json({ error: 'Missing itemId' }, { status: 400 });
  if (!files.length) return NextResponse.json({ error: 'Tick at least one photo for the AI.' }, { status: 400 });

  const db = supabaseAdmin;
  const { data: item, error: itemErr } = await db.from('stock_items')
    .select('id, code, sku, name, brand, size, condition, measurements, notes, status, category_id').eq('id', itemId).single();
  if (itemErr || !item) return NextResponse.json({ error: 'Item not found' }, { status: 404 });
  if (item.status !== 'generate') return NextResponse.json({ error: 'This item is not in Generate.' }, { status: 400 });

  const [{ data: cat }, { data: plats }, { data: modelRow }] = await Promise.all([
    item.category_id ? db.from('stock_categories').select('name, sku_code, measurements').eq('id', item.category_id).single() : Promise.resolve({ data: null }),
    db.from('stock_platforms').select('id, name, prompt, template').eq('active', true),
    db.from('stock_settings').select('value').eq('key', 'ai_model').maybeSingle(),
  ]);
  const model = String(modelRow?.value ?? LISTING_MODELS[0].id);
  if (!isListingModelId(model)) return NextResponse.json({ error: `Unknown AI model: ${model}` }, { status: 400 });
  const active = plats ?? [];
  // The platform whose listing this one uses: itself, unless it copies another active one (LISTING_COPIES).
  const sourceOf = (p: (typeof active)[number]) => active.find((x) => x.name === LISTING_COPIES[p.name]) ?? p;
  // Regenerating one of a copied pair redoes both, so they stay the same.
  const redo = new Set(active.filter((p) => only.includes(p.name)).map((p) => sourceOf(p).id));
  const targets = active.filter((p) => ((WRITERS as readonly string[]).includes(p.name) || !!p.prompt?.trim()) && (!only.length || redo.has(sourceOf(p).id)));
  if (!targets.length) return NextResponse.json({ error: 'No platform to write for.' }, { status: 400 });

  await db.from('stock_items').update({ generating_at: new Date().toISOString() }).eq('id', itemId);
  try {
    const category = cat?.name ?? '';
    const measurements = Object.entries((item.measurements ?? {}) as Record<string, string>).filter(([, v]) => v).map(([k, v]) => `${k}: ${v} in`).join('; ');
    const photos = await Promise.all(files.map(async (f) => ({ base64: Buffer.from(await f.arrayBuffer()).toString('base64'), mimeType: f.type || 'image/jpeg' })));
    const input = { photos, category, brand: item.brand ?? '', size: item.size ?? '', measurementsNotes: measurements, sellerNotes: item.notes ?? '', model };

    // Each platform on its own, so one failing doesn't lose the others.
    const written = await Promise.all(targets.filter((p) => sourceOf(p) === p).map(async (p) => {
      try {
        const inp = { ...input, style: p.prompt };
        return { p, out: p.name === 'Vinted' ? await generateVintedContent(inp) : p.name === 'Depop' ? await generateDepopContent(inp) : await generateGenericContent({ ...inp, style: p.prompt ?? '' }) };
      }
      catch (e) { const err = e instanceof Error ? e.message : String(e); console.error(`[generate] ${item.code} ${p.name}: ${err}`); return { p, err }; }
    }));
    // A copying platform gets its source's result (or its failure): no AI request of its own.
    const results = targets.map((p) => ({ ...written.find((w) => w.p === sourceOf(p))!, p, src: sourceOf(p) }));

    // The SKU: given the first time anything is written (its category's code + the next number).
    let sku: string | null = item.sku;
    if (!sku && results.some((r) => 'out' in r)) {
      if (!cat?.sku_code) throw new Error('Pick a category first: the SKU needs one.');
      const { data: next, error } = await db.rpc('generate_next_sku', { sku_prefix: cat.sku_code });
      if (error || !next) throw new Error(error?.message || 'Couldn\'t get a SKU.');
      sku = String(next);
      await db.from('stock_items').update({ sku }).eq('id', itemId);
    }

    // The item's measurements, in its category's order (Settings → Items).
    const m = (item.measurements ?? {}) as Record<string, string>, order = [...((cat as any)?.measurements ?? []), ...Object.keys(m)];
    const meas = [...new Set(order)].filter((k) => m[k]).map((k) => [k, m[k]] as [string, string]);
    const base = { brand: item.brand ?? '', size: item.size ?? '', condition: item.condition ?? '', sku: sku ?? '', category };
    for (const r of results) {
      await db.from('stock_listings').delete().eq('item_id', itemId).eq('platform_id', r.p.id);
      if ('out' in r && r.out) {
        const c = r.out.content as any;
        const full = fillFormat(formatFor(r.src.name, (r.src.template as any)?.format), r.src.name, { ...base, title: c.title, description: c.description, itemType: c.itemType, tags: c.tags, measurements: meas });
        // The templates open with the title; in Stock the title has its own field, so the description starts after it (Eryk, 30 Nov).
        const description = full.slice(full.indexOf('\n\n') + 2);
        await db.from('stock_listings').insert({ item_id: itemId, platform_id: r.p.id, title: c.title, description, model });
      } else {
        await db.from('stock_listings').insert({ item_id: itemId, platform_id: r.p.id, model, failed: true });
      }
    }

    const { data: failedRows } = await db.from('stock_listings').select('id').eq('item_id', itemId).eq('failed', true);
    const failed = results.filter((r) => !('out' in r)).map((r) => r.p.name);
    const errors = Object.fromEntries(results.filter((r) => 'err' in r).map((r) => [r.p.name, (r as { err: string }).err]));
    const done = !(failedRows ?? []).length;
    await db.from('stock_items').update({ generating_at: null, ...(done ? { status: 'upload' } : {}) }).eq('id', itemId);
    return NextResponse.json({ ok: true, sku, failed, errors, done });
  } catch (e) {
    console.error(`[generate] ${item.code}:`, e);
    await db.from('stock_items').update({ generating_at: null }).eq('id', itemId);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Generate failed' }, { status: 500 });
  }
}
