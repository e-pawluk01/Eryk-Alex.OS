// The AI models Stock can write listings with (Settings → Listings), by their OpenRouter ids.
// Shared by the setting and the API route, so the route only ever sends a
// model that's on this list.
export const LISTING_MODELS = [
  { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen" }, // 2.5 Pro was retired by OpenRouter (13 Dec)
  { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5" },
] as const;

export type ListingModelId = (typeof LISTING_MODELS)[number]["id"];

export function isListingModelId(id: string): id is ListingModelId {
  return LISTING_MODELS.some((m) => m.id === id);
}
