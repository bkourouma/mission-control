/** Réponse bulk_traffic_estimation écrite à la main. Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel. */

export const BULK_TRAFFIC_URLS = ["https://www.exemple-a.com/a/", "https://exemple-b.com/b", "https://exemple-c.fr/c"];

/** La troisième page n'a pas de donnée ; la cible de la première est rendue avec une casse et sans « / » final. */
export const BULK_TRAFFIC_RESULT = {
  items_count: 2,
  items: [
    { type: "page", target: "https://WWW.Exemple-A.com/a", metrics: { organic: { etv: 1234.5, count: 87 } } },
    { type: "page", target: "https://exemple-b.com/b/", metrics: { organic: { etv: 0, count: 3 } } },
  ],
};
