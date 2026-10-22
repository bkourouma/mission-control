/**
 * Réponses de recherche d'idées écrites à la main. Forme supposée d'après la documentation DataForSEO, à confirmer au
 * premier appel réel.
 */

function months(volumes: (number | null)[], lastYear = 2026, lastMonth = 9): unknown[] {
  return volumes.map((search_volume, i) => {
    const offset = volumes.length - 1 - i;
    const index = lastYear * 12 + (lastMonth - 1) - offset;
    return { year: Math.floor(index / 12), month: (index % 12) + 1, search_volume };
  });
}

/** keyword_ideas (et keyword_suggestions, même forme). */
export const KEYWORD_IDEAS_RESULT = {
  se_type: "google",
  seed_keywords: ["assurance auto"],
  total_count: 4521,
  items_count: 6,
  items: [
    {
      keyword: "Assurance Auto",
      keyword_info: {
        search_volume: 110000,
        cpc: 4.52,
        competition: 0.87,
        monthly_searches: months([90000, 95000, null, 100000, 105000, 110000, 120000, 130000, 125000, 115000, 110000, 112000, 108000]),
      },
      keyword_properties: { keyword_difficulty: 62, core_keyword: "assurance automobile" },
      search_intent_info: { main_intent: "commercial" },
      serp_info: { serp_item_types: ["organic", "paid", "people_also_ask", "video_carousel", "video", "images", "inconnu_xyz"] },
    },
    {
      keyword: "assurance auto pas chère",
      keyword_info: { search_volume: 14800, cpc: 3.1, competition: 0.95 },
      keyword_properties: { keyword_difficulty: 38 },
      search_intent_info: { main_intent: "transactional" },
      serp_info: { serp_item_types: ["featured_snippet", "ai_overview"] },
    },
    {
      // doublon du premier (casse et espaces différents) : ignoré
      keyword: "  ASSURANCE   auto ",
      keyword_info: { search_volume: 1 },
    },
    {
      keyword: "comment choisir une assurance auto",
      keyword_info: { search_volume: null, cpc: null, competition: 3 },
      keyword_properties: { keyword_difficulty: null },
      search_intent_info: { main_intent: "autre" },
    },
    { keyword_info: { search_volume: 500 } },
    { keyword: "", keyword_info: { search_volume: 400 } },
  ],
};

/** related_keywords. */
export const RELATED_KEYWORDS_RESULT = {
  total_count: 230,
  items_count: 3,
  items: [
    {
      depth: 0,
      keyword_data: {
        keyword: "assurance auto",
        keyword_info: { search_volume: 110000, cpc: 4.52, competition: 0.87 },
        keyword_properties: { keyword_difficulty: 62 },
        search_intent_info: { main_intent: "commercial" },
        serp_info: { serp_item_types: ["local_pack", "knowledge_graph"] },
      },
      related_keywords: ["assurance voiture"],
    },
    {
      depth: 1,
      keyword_data: {
        keyword: "assurance voiture",
        keyword_info: { search_volume: 40500, cpc: 3.9, competition: 0.8 },
        keyword_properties: { keyword_difficulty: 55, core_keyword: "assurance auto" },
        search_intent_info: { main_intent: "informational" },
      },
    },
    { depth: 2, keyword_data: null },
  ],
};

/** Réponse sans résultat. */
export const EMPTY_IDEAS_RESULT = { total_count: 0, items_count: 0, items: null };
