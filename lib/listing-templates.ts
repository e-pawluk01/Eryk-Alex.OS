// ---------- Stock: the listing layout as an editable format (Settings → Listings, Eryk 10 Dec) ----------
// {placeholders} are filled in from the item. {measurements} becomes the Flat Measurements block, or nothing.

export const PLACEHOLDERS = ["title", "description", "brand", "size", "condition", "sku", "measurements", "item type", "tags"] as const;

// Platforms that use another platform's title and description as they are, instead of being written by the AI
// (Eryk, 30 Dec: Depop copies Vinted for now). Remove the entry to have Depop written on its own again.
export const LISTING_COPIES: Record<string, string> = { Depop: "Vinted" };

export const DEFAULT_FORMAT: Record<string, string> = {
  Vinted: `{title}

｡°✩ Item Details ✩°｡⋆
★ Brand: {brand}
★ Size: {size}
★ Condition: {condition}
★ SKU: {sku}
{measurements}
⋆｡°✩ Please Read Carefully ✩°｡⋆
★ Condition Note: We do our best to thoroughly inspect every piece! Any minor damages, stains, rips, or signs of wear are clearly shown in the photos and reflected in the price. Please swipe through all images before buying!
★ What's included: Please note that this sale includes ONLY the {item type}. All other accessories, clothes, or props are for styling examples only.
★ We have a dog and a bunny! While we do our absolute best to ensure every item is cleaned before shipping, we can't guarantee they are 100% free of stray hairs. Please keep this in mind if you have severe allergies!
★ Shop Policies: For more information on returns, shipping, and other details, please check out the 'about' section on our profile.

˚₊‧꒰ა ☆ ໒꒱ ‧₊˚ Tags: {tags}`,
  Depop: `✩°｡⋆ {title} ✩°｡⋆

{description}

｡°✩ Item Details ✩°｡⋆

Brand: {brand}
Size: {size}
Condition: {condition}
SKU: {sku}
{measurements}
⋆｡°✩ Please Read Carefully ✩°｡⋆

Any minor damages, stains, or signs of wear are clearly shown in photos. Please swipe through before buying. Sale includes ONLY the {item type}. Prepared with care in a smoke-free, pet-friendly home (dog and bunny). Questions welcome!

˚₊‧꒰ა ☆ ໒꒱ ‧₊˚ Tags: {tags}`,
};
const GENERIC_FORMAT = `{title}

{description}

Brand: {brand}
Size: {size}
Condition: {condition}
SKU: {sku}
{measurements}
Tags: {tags}`;
export const formatFor = (platform: string, saved?: string | null) => saved?.trim() ? saved : DEFAULT_FORMAT[platform] ?? GENERIC_FORMAT;

export function fillFormat(format: string, platform: string, v: {
  title: string; description?: string; brand: string; size: string; condition: string; sku: string; itemType: string; tags: string[]; measurements: [string, string][];
}): string {
  const star = platform === "Vinted" ? "★ " : "";
  const meas = v.measurements.length
    ? `\n｡°✩ Flat Measurements ✩°｡⋆\n${platform === "Depop" ? "\n" : ""}${v.measurements.map(([k, x]) => `${star}${k}: ~${x}"`).join("\n")}\n`
    : "";
  const vals: Record<string, string> = {
    title: v.title, description: v.description ?? "", brand: v.brand, size: v.size, condition: v.condition, sku: v.sku,
    measurements: meas, "item type": v.itemType, tags: v.tags.map((t) => `#${t}`).join(" "),
  };
  return format.replace(/\{(title|description|brand|size|condition|sku|measurements|item type|tags)\}/g, (_, k) => vals[k]);
}
