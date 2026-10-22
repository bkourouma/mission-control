/** Réponse SERP live advanced écrite à la main. Forme supposée d'après la documentation DataForSEO, à confirmer au premier appel réel. */

function organic(rank: number, domain: string, path: string, title: string) {
  return { type: "organic", rank_group: rank, rank_absolute: rank + 2, url: `https://${domain}${path}`, domain, title };
}

/** 12 résultats naturels désordonnés, mêlés à d'autres éléments. */
export const SERP_RESULT = {
  keyword: "logiciel facturation",
  items: [
    { type: "ai_overview", rank_group: 1 },
    organic(3, "www.exemple-c.fr", "/c", "Troisième"),
    organic(1, "www.Exemple-A.com", "/a/", "Premier"),
    { type: "people_also_ask", rank_group: 2 },
    organic(2, "exemple-b.com", "/b", "Deuxième"),
    organic(4, "d.example.org", "/d", "Quatrième"),
    organic(5, "e.example.org", "/e", "Cinquième"),
    organic(6, "f.example.org", "/f", "Sixième"),
    organic(7, "g.example.org", "/g", "Septième"),
    organic(8, "h.example.org", "/h", "Huitième"),
    organic(9, "i.example.org", "/i", "Neuvième"),
    organic(10, "j.example.org", "/j", "Dixième"),
    organic(11, "k.example.org", "/k", "Onzième"),
    organic(12, "l.example.org", "/l", "Douzième"),
  ],
};

/** Un résultat sans url ni titre. */
export const SERP_PARTIAL = {
  items: [{ type: "organic", rank_group: 1, domain: "exemple-a.com" }],
};
