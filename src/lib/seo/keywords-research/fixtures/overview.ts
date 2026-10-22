/** Réponse keyword_overview écrite à la main. Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel. */

function month(year: number, m: number, volume: number | null) {
  return { year, month: m, search_volume: volume };
}

/** Résultat complet (volume, tendance sur 14 mois désordonnée avec un mois sans volume, fonctionnalités de la page). */
export const OVERVIEW_RESULT = {
  se_type: "google",
  items_count: 1,
  items: [
    {
      keyword: "Logiciel Facturation",
      keyword_info: {
        search_volume: 1900,
        cpc: 4.25,
        competition: 0.62,
        global_search_volume: 5400,
        monthly_searches: [
          month(2026, 3, 1800),
          month(2025, 12, 1700),
          month(2026, 1, 1750),
          month(2025, 11, 1600),
          month(2026, 2, null),
          month(2026, 4, 1900),
          month(2026, 5, 2000),
          month(2026, 6, 2100),
          month(2026, 7, 2200),
          month(2026, 8, 2300),
          month(2026, 9, 2400),
          month(2026, 10, 2500),
          month(2025, 10, 1500),
          month(2025, 9, 1400),
        ],
      },
      keyword_properties: { keyword_difficulty: 54, core_keyword: "Facturation" },
      search_intent_info: { main_intent: "commercial" },
      serp_info: {
        serp_item_types: ["featured_snippet", "people_also_ask", "video_carousel", "video", "images", "hotels_pack", "ai_overview", "organic", "people_also_ask"],
      },
    },
  ],
};

/** Réponse sans aucun chiffre. */
export const OVERVIEW_EMPTY_ITEM = { items: [{ keyword: "mot rare" }] };

/** Réponse sans item. */
export const OVERVIEW_NO_ITEM = { items_count: 0, items: [] };
