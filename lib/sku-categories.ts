// Resale category -> 2-letter SKU code. Pure data, safe to import anywhere
// (client or server). Stock makes the SKUs, in the database (generate_next_sku).
export const SKU_CATEGORIES: { name: string; code: string }[] = [
  { name: "Outerwear", code: "OU" },
  { name: "Jumpers & Sweaters", code: "JU" },
  { name: "Suits & Blazers", code: "SB" },
  { name: "Dresses", code: "DR" },
  { name: "Skirts", code: "SK" },
  { name: "Tops & t-shirts", code: "TO" },
  { name: "Blouses", code: "BL" },
  { name: "Jeans", code: "JS" },
  { name: "Trousers", code: "TR" },
  { name: "Shorts", code: "ST" },
  { name: "Lingerie & nightwear", code: "LN" },
  { name: "Activewear", code: "AC" },
  { name: "Shoes", code: "SH" },
  { name: "Bags", code: "BA" },
  { name: "Accessories", code: "AS" },
];
