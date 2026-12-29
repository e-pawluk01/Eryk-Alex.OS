import { getMeasurementLabels } from "./measurement-labels";
import { ListingModelId } from "./listing-models";

// Depop and Vinted listing content, written by the AI from the item's photos
// and details. The AI only ever returns discrete fields as JSON — it never
// writes the full file itself, so the fixed template wording in
// lib/listing-templates.ts can never be altered by a model response.

const NICHE_VOCAB = "Y2K, McBling, coquette, whimsigoth, mall goth, indie sleaze, Barbiecore, grunge, cybery2k, western core, alt, preppy";

const VOICE_EXAMPLES = `Reference examples of the shop's actual voice — match this level of specificity, don't write generic marketing copy:

1. "Acid Wash Mid Rise Skinny Jeans" — "Acid wash low rise skinny leg jeans with contrast stitching and pocket detailing. Classic 00s Y2K denim with an alt, worn-in feel." Tags: y2k, acidwash, skinnyjeans, next, vintage

2. "Grey Marl Neon Pink Logo Tee" — "Dark grey marl fitted t-shirt with a neon pink graphic logo. Indie sleaze, trashy 00s piece with a bold Y2K feel." Tags: indiesleaze, y2k, superdry, vintagetee, 00s

3. "Hot Pink Flamingo Polo Top" — "Hot pink polo shirt with flamingo embroidery and cap sleeves. Preppy Barbiecore piece with a fitted, fun Y2K feel." Tags: barbiecore, y2k, polo, preppy, vintage`;

// The writing style for each platform (Settings → Listings → prompt). Saved prompts replace these;
// the reply shape below each generator stays in the code, so the app can always read the answer.
export const DEFAULT_STYLE: Record<string, string> = {
  Depop: `You write Depop resale listings for a secondhand fashion shop specialising in Y2K and niche aesthetics. Look at the item photos and the details given.
Title: short, punchy, aesthetic-led. Lean on specific subculture/aesthetic vocabulary (${NICHE_VOCAB}) rather than generic phrases like "giving vibes". Do not start with the brand and do not include the size.
Description: 1-2 sentences, natural keyword-rich prose, no hashtags.
Tags: exactly 5. Each tag is a single lowercase word or squashed-together compound with NO spaces (e.g. "acidwash" not "acid wash"). Include the brand as one of the 5 if given.
Never invent or estimate a measurement that wasn't actually given. If seller notes are given, trust them over what you can see in the photos for anything a photo can't show (a hidden flaw, how it actually fits, a repair), and factor them into the description when relevant.

${VOICE_EXAMPLES}`,
  Vinted: `You write Vinted listing titles and tags for a secondhand fashion shop specialising in Y2K and niche aesthetics. Look at the item photos and the details given.
Title: ONE dense, keyword-stacked title: brand, size, fit, wash/colour, standout features, and aesthetic terms (${NICHE_VOCAB}). Aim for 90-98 characters, NEVER exceed 100. Style target: "Y2K Mudd Rhinestone Embellished Cross Flap Pocket Jeans Dark Wash Contrast Stitch Vintage" (91 characters) — real searchable density, no filler words.
Tags: exactly 15. Each tag is a single lowercase word or squashed-together compound with NO spaces. Mix broad aesthetic tags, specific micro-trends, precise item descriptors, and the brand.
Never invent or estimate a measurement that wasn't actually given.

${VOICE_EXAMPLES}`,
};

/** A platform with no built-in writer (eBay, or one added later): title, description, tags. */
export async function generateGenericContent(input: ItemInput & { style: string }): Promise<{ content: DepopContent; cost: number | null }> {
  const systemPrompt = `${input.style}

Reply with strict JSON only (no markdown, no commentary) in exactly this shape:
{ "title": string, "description": string, "tags": string[], "itemType": string /* a plain noun for the item, e.g. "jeans" */ }`;
  const { parsed, cost } = await callOpenRouter(input.model, systemPrompt, buildUserText(input), input.photos);
  return { content: { title: (parsed.title as string) ?? "", description: (parsed.description as string) ?? "", tags: Array.isArray(parsed.tags) ? (parsed.tags as string[]) : [],
    itemType: (parsed.itemType as string) ?? input.category, measurement1Value: "", measurement2Value: "" }, cost };
}

interface Photo {
  base64: string;
  mimeType: string;
}

interface ItemInput {
  photos: Photo[];
  category: string;
  brand: string;
  size: string;
  measurementsNotes: string;
  sellerNotes: string;
  model: ListingModelId;
  style?: string | null; // the saved writing style; none = the built-in one
}

function buildUserText(input: ItemInput): string {
  return [
    `Category: ${input.category}`,
    `Brand: ${input.brand}`,
    `Size: ${input.size}`,
    `Measurement notes: ${input.measurementsNotes || "(none given)"}`,
    `Seller notes (things not visible in the photos): ${input.sellerNotes || "(none given)"}`,
  ].join("\n");
}

function buildImageContent(photos: Photo[]) {
  return photos.map((photo) => ({
    type: "image_url",
    image_url: { url: `data:${photo.mimeType};base64,${photo.base64}` },
  }));
}

// What one AI call came back with, plus what OpenRouter charged for it (in
// dollars), or null if it didn't say.
interface AiResult {
  parsed: Record<string, unknown>;
  cost: number | null;
}

async function callOpenRouter(model: ListingModelId, systemPrompt: string, userText: string, photos: Photo[]): Promise<AiResult> {
  const content: unknown[] = [{ type: "text", text: userText }, ...buildImageContent(photos)];

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content },
      ],
    }),
  });

  // Plain-words reasons, with what OpenRouter itself said (Eryk, 13 Dec: the old message didn't say why).
  if (!res.ok) {
    const said = await res.json().then((j) => j?.error?.message as string | undefined).catch(() => undefined);
    const why = res.status === 401 ? "the OpenRouter key isn't valid" : res.status === 402 ? "OpenRouter is out of credit" : res.status === 429 ? "too many requests at once, try again in a minute"
      : res.status === 404 || res.status === 400 ? `the model ${model} couldn't take this request` : res.status >= 500 ? "OpenRouter is having problems right now" : `status ${res.status}`;
    throw new Error(`AI service error: ${why}${said ? ` (${said})` : ""}.`);
  }

  const data = await res.json();
  if (data?.error) throw new Error(`AI service error: ${data.error.message ?? "unknown"}.`);
  const raw: string | undefined = data.choices?.[0]?.message?.content;
  if (!raw) throw new Error(`The AI sent back an empty answer${data.choices?.[0]?.finish_reason ? ` (${data.choices[0].finish_reason})` : ""}.`);

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error(`The AI didn't answer in the listing format. It said: "${raw.slice(0, 120)}"`);
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(jsonMatch[0]); } catch { throw new Error("The AI's answer was cut off or broken, so it couldn't be read."); }
  const cost = typeof data.usage?.cost === "number" ? data.usage.cost : null;
  return { parsed, cost };
}

export interface DepopContent {
  title: string;
  description: string;
  tags: string[];
  itemType: string;
  measurement1Value: string;
  measurement2Value: string;
}

export async function generateDepopContent(input: ItemInput): Promise<{ content: DepopContent; cost: number | null }> {
  const labels = getMeasurementLabels(input.category);
  const measurementInstruction = labels
    ? `"measurement1Value": string, // the "${labels[0]}" measurement in inches, ONLY if explicitly given in the measurement notes, else ""\n  "measurement2Value": string, // the "${labels[1]}" measurement in inches, ONLY if explicitly given in the measurement notes, else ""`
    : `"measurement1Value": "", "measurement2Value": "" // this category has no flat-measurement section — always leave these blank`;

  const shape = `You write Depop resale listings for a secondhand fashion shop specialising in Y2K and niche aesthetics. Look at the item photos and the details given, then reply with strict JSON only (no markdown, no commentary) in exactly this shape:
{
  "title": string,        // short, punchy, aesthetic-led title. Lean on specific subculture/aesthetic vocabulary (${NICHE_VOCAB}) rather than generic phrases like "giving vibes". Do not start with the brand and do not include the size.
  "description": string,  // 1-2 sentences, natural keyword-rich prose, no hashtags
  "tags": string[],       // exactly 5 tags. Each tag is a single lowercase word or squashed-together compound with NO spaces (e.g. "acidwash" not "acid wash"). Include the brand as one of the 5 if given.
  "itemType": string,     // a natural singular or plural noun for this item (e.g. "jeans", "top", "dress", "jacket") for use in the sentence "Sale includes ONLY the {itemType}"
  ${measurementInstruction}
}
Never invent or estimate a measurement that wasn't actually given — leave it blank rather than guess. If seller notes are given, trust them over what you can see in the photos for anything a photo can't show (a hidden flaw, how it actually fits, a repair), and factor them into the description when relevant.

${VOICE_EXAMPLES}`;
  const systemPrompt = input.style?.trim() ? `${input.style.trim()}\n\nReply with strict JSON only (no markdown, no commentary) in exactly this shape:\n${shape.slice(shape.indexOf('{'), shape.lastIndexOf('}') + 1)}` : shape;

  const { parsed, cost } = await callOpenRouter(input.model, systemPrompt, buildUserText(input), input.photos);
  const content = {
    title: (parsed.title as string) ?? "",
    description: (parsed.description as string) ?? "",
    tags: Array.isArray(parsed.tags) ? (parsed.tags as string[]).slice(0, 5) : [],
    itemType: (parsed.itemType as string) ?? input.category,
    measurement1Value: (parsed.measurement1Value as string) ?? "",
    measurement2Value: (parsed.measurement2Value as string) ?? "",
  };
  return { content, cost };
}

export interface VintedContent {
  title: string;
  tags: string[];
  itemType: string;
  measurement1Value: string;
  measurement2Value: string;
}

export async function generateVintedContent(input: ItemInput): Promise<{ content: VintedContent; cost: number | null }> {
  const labels = getMeasurementLabels(input.category);
  const measurementInstruction = labels
    ? `"measurement1Value": string, // the "${labels[0]}" measurement in inches, ONLY if explicitly given in the measurement notes, else ""\n  "measurement2Value": string, // the "${labels[1]}" measurement in inches, ONLY if explicitly given in the measurement notes, else ""`
    : `"measurement1Value": "", "measurement2Value": "" // this category has no flat-measurement section — always leave these blank`;

  const shape = `You write Vinted listing titles and tags for a secondhand fashion shop specialising in Y2K and niche aesthetics. Look at the item photos and the details given, then reply with strict JSON only (no markdown, no commentary) in exactly this shape:
{
  "title": string,    // ONE dense, keyword-stacked title: brand, size, fit, wash/colour, standout features, and aesthetic terms (${NICHE_VOCAB}). Aim for 90-98 characters, NEVER exceed 100. Style target: "Y2K Mudd Rhinestone Embellished Cross Flap Pocket Jeans Dark Wash Contrast Stitch Vintage" (91 characters) — real searchable density, no filler words.
  "tags": string[],   // exactly 15 tags. Each tag is a single lowercase word or squashed-together compound with NO spaces. Mix broad aesthetic tags, specific micro-trends, precise item descriptors, and the brand.
  "itemType": string, // a natural singular or plural noun for this item (e.g. "jeans", "top", "dress") for use in the sentence "Sale includes ONLY the {itemType}"
  ${measurementInstruction}
}
Never invent or estimate a measurement that wasn't actually given — leave it blank rather than guess.

${VOICE_EXAMPLES}`;
  const systemPrompt = input.style?.trim() ? `${input.style.trim()}\n\nReply with strict JSON only (no markdown, no commentary) in exactly this shape:\n${shape.slice(shape.indexOf('{'), shape.lastIndexOf('}') + 1)}` : shape;

  const { parsed, cost } = await callOpenRouter(input.model, systemPrompt, buildUserText(input), input.photos);
  const title = ((parsed.title as string) ?? "").slice(0, 100);
  const content = {
    title,
    tags: Array.isArray(parsed.tags) ? (parsed.tags as string[]).slice(0, 15) : [],
    itemType: (parsed.itemType as string) ?? input.category,
    measurement1Value: (parsed.measurement1Value as string) ?? "",
    measurement2Value: (parsed.measurement2Value as string) ?? "",
  };
  return { content, cost };
}
