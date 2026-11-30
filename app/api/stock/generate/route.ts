import { NextResponse } from 'next/server';
// Server-only: writes listings past RLS with the service role, after checking who's asking.
import { supabaseAdmin } from '@/lib/supabase-admin';
import { generateDepopContent, generateVintedContent } from '@/lib/listing-ai';
import { buildDepopText, buildVintedText } from '@/lib/listing-templates';
import { isListingModelId, LISTING_MODELS } from '@/lib/listing-models';

// Generate (Eryk, 30 Nov; mockup v24–29): one item's listings, written by the AI from the photos ticked
// "for the AI" (sent from the browser, which reads them from OS Photos) and the item's details.
//   POST multipart: itemId, photos (files), only (optional, repeatable: platform names to redo — Regenerate)
// Each platform gets a stock_listings row (title + description); a platform that errors is saved as failed.
// The SKU is given the first time anything is written. Nothing failed → the item moves to Upload.

export const maxDuration = 300;

const ALLOWED = ['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com'];
// Platforms the AI can write for today (lib/listing-ai.ts). Others (eBay) are left for later.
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
    item.category_id ? db.from('stock_categories').select('name, sku_code').eq('id', item.category_id).single() : Promise.resolve({ data: null }),
    db.from('stock_platforms').select('id, name').eq('active', true),
    db.from('stock_settings').select('value').eq('key', 'ai_model').maybeSingle(),
  ]);
  const model = String(modelRow?.value ?? LISTING_MODELS[0].id);
  if (!isListingModelId(model)) return NextResponse.json({ error: `Unknown AI model: ${model}` }, { status: 400 });
  const targets = (plats ?? []).filter((p) => (WRITERS as readonly string[]).includes(p.name) && (!only.length || only.includes(p.name)));
  if (!targets.length) return NextResponse.json({ error: 'No platform to write for.' }, { status: 400 });

  await db.from('stock_items').update({ generating_at: new Date().toISOString() }).eq('id', itemId);
  try {
    const category = cat?.name ?? '';
    const measurements = Object.entries((item.measurements ?? {}) as Record<string, string>).filter(([, v]) => v).map(([k, v]) => `${k}: ${v} in`).join('; ');
    const photos = await Promise.all(files.map(async (f) => ({ base64: Buffer.from(await f.arrayBuffer()).toString('base64'), mimeType: f.type || 'image/jpeg' })));
    const input = { photos, category, brand: item.brand ?? '', size: item.size ?? '', measurementsNotes: measurements, sellerNotes: item.notes ?? '', model };

    // Each platform on its own, so one failing doesn't lose the others.
    const results = await Promise.all(targets.map(async (p) => {
      try { return { p, out: p.name === 'Vinted' ? await generateVintedContent(input) : await generateDepopContent(input) }; }
      catch (e) { return { p, err: e instanceof Error ? e.message : 'Failed' }; }
    }));

    // The SKU: given the first time anything is written (its category's code + the next number).
    let sku: string | null = item.sku;
    if (!sku && results.some((r) => 'out' in r)) {
      if (!cat?.sku_code) throw new Error('Pick a category first: the SKU needs one.');
      const { data: next, error } = await db.rpc('generate_next_sku', { sku_prefix: cat.sku_code });
      if (error || !next) throw new Error(error?.message || 'Couldn\'t get a SKU.');
      sku = String(next);
      await db.from('stock_items').update({ sku }).eq('id', itemId);
    }

    const base = { brand: item.brand ?? '', size: item.size ?? '', condition: item.condition ?? '', sku: sku ?? '', category };
    for (const r of results) {
      await db.from('stock_listings').delete().eq('item_id', itemId).eq('platform_id', r.p.id);
      if ('out' in r && r.out) {
        const c = r.out.content as any;
        const full = r.p.name === 'Vinted' ? buildVintedText({ ...c, ...base }) : buildDepopText({ ...c, ...base });
        // The templates open with the title; in Stock the title has its own field, so the description starts after it (Eryk, 30 Nov).
        const description = full.slice(full.indexOf('\n\n') + 2);
        await db.from('stock_listings').insert({ item_id: itemId, platform_id: r.p.id, title: c.title, description, model });
      } else {
        await db.from('stock_listings').insert({ item_id: itemId, platform_id: r.p.id, model, failed: true });
      }
    }

    const { data: failedRows } = await db.from('stock_listings').select('id').eq('item_id', itemId).eq('failed', true);
    const failed = results.filter((r) => !('out' in r)).map((r) => r.p.name);
    const done = !(failedRows ?? []).length;
    await db.from('stock_items').update({ generating_at: null, ...(done ? { status: 'upload' } : {}) }).eq('id', itemId);
    return NextResponse.json({ ok: true, sku, failed, done });
  } catch (e) {
    await db.from('stock_items').update({ generating_at: null }).eq('id', itemId);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Generate failed' }, { status: 500 });
  }
}
