/** Réponse ranked_keywords (une ligne demandée) écrite à la main. Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel. */

export const RANKED_RESULT = {
  target: "https://exemple-a.com/a",
  total_count: 342,
  items_count: 1,
  items: [{ keyword_data: { keyword: "logiciel facturation" } }],
};

export const RANKED_NO_TOTAL = { items_count: 0, items: [] };
