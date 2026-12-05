/**
 * Réponse task_get/advanced réaliste (forme documentée par DataForSEO, à confirmer au premier appel réel) avec un bloc
 * « Autres questions posées ». Données fictives, utilisées par les tests seulement.
 */
export function paaTaskFixture(paaItems: unknown[], extraItems: unknown[] = []): Record<string, unknown> {
  return {
    id: "paa-task-1",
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
        datetime: "2026-12-05 08:15:00 +00:00",
        se_results_count: 420000,
        items: [
          { type: "organic", rank_group: 1, rank_absolute: 1, domain: "exemple.com", url: "https://exemple.com/", title: "Exemple" },
          { type: "people_also_ask", rank_group: 1, rank_absolute: 2, items: paaItems },
          ...extraItems,
        ],
      },
    ],
  };
}

export function paaElement(title: string, domain = "reponse.example.org"): Record<string, unknown> {
  return {
    type: "people_also_ask_element",
    title,
    seed_question: null,
    xpath: "/html/body/div[1]",
    expanded_element: [{ type: "people_also_ask_expanded_element", title: `Réponse à ${title}`, url: `https://${domain}/a`, domain, description: "Texte de la réponse." }],
  };
}
