/**
 * Réponse task_get/advanced réaliste pour le top 10 enregistré (forme documentée par DataForSEO, à confirmer au premier appel réel) :
 * 12 résultats naturels avec extraits, plus featured snippet, PAA, pack local, AI overview, images, vidéos, panneau de connaissances,
 * « À la une » et recherches associées. Données fictives, utilisées par les tests seulement.
 */
export function organicItem(rank: number, absolute: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "organic",
    rank_group: rank,
    rank_absolute: absolute,
    domain: `www.Site${rank}.com`,
    url: `https://www.site${rank}.com/page-${rank}`,
    title: `Titre ${rank}`,
    description: `Extrait   du résultat ${rank}.`,
    ...extra,
  };
}

export function top10TaskFixture(): Record<string, unknown> {
  const items: unknown[] = [
    { type: "ai_overview", rank_group: 1, rank_absolute: 1, items: [{ type: "ai_overview_element", references: [{ source: "x", url: "https://ia.example.org/a" }] }] },
    { type: "featured_snippet", rank_group: 1, rank_absolute: 2, url: "https://snippet.example.com/x", domain: "snippet.example.com", title: "Snippet" },
    { type: "people_also_ask", rank_group: 1, rank_absolute: 3, items: [{ type: "people_also_ask_element", title: "Pourquoi ?", expanded_element: [{ url: "https://paa.example.org/r", domain: "paa.example.org" }] }] },
    organicItem(1, 4),
    { type: "local_pack", rank_group: 1, rank_absolute: 5, items: [{ type: "local_pack", domain: "local.example.ci", url: "https://local.example.ci/" }] },
    organicItem(2, 6),
    { type: "images", rank_group: 1, rank_absolute: 7, items: [{ type: "images_element", url: "https://img.example.com/i" }] },
    organicItem(3, 8),
    { type: "video_carousel", rank_group: 1, rank_absolute: 9, items: [{ type: "video_element", url: "https://www.youtube.com/watch?v=1" }] },
    organicItem(4, 10),
    organicItem(5, 11),
    { type: "knowledge_graph", rank_group: 1, rank_absolute: 12, url: "https://fr.wikipedia.org/wiki/X", domain: "fr.wikipedia.org" },
    organicItem(6, 13),
    { type: "top_stories", rank_group: 1, rank_absolute: 14, items: [{ type: "top_stories_element", url: "https://presse.example.fr/a" }, { type: "top_stories_element", url: "https://presse.example.fr/b" }] },
    organicItem(7, 15),
    organicItem(8, 16),
    organicItem(9, 17),
    organicItem(10, 18),
    organicItem(11, 19),
    organicItem(12, 20),
    { type: "related_searches", rank_group: 1, rank_absolute: 21, items: [{ type: "related_searches_element", title: "autre recherche" }] },
  ];
  return {
    id: "top10-task-1",
    status_code: 20000,
    status_message: "Ok.",
    cost: 0.006,
    data: { device: "desktop", keyword: "logiciel de gestion de clinique", location_code: 2384, language_code: "fr" },
    result: [
      {
        keyword: "logiciel de gestion de clinique",
        type: "organic",
        location_code: 2384,
        language_code: "fr",
        datetime: "2026-12-14 08:15:00 +00:00",
        se_results_count: 420000,
        items,
      },
    ],
  };
}
