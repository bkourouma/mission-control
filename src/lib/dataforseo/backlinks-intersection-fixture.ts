/**
 * Réponse type de `POST /v3/backlinks/domain_intersection/live`, écrite d'après la documentation DataForSEO (forme À
 * CONFIRMER au premier appel réel). Sert aux tests : aucune donnée réelle, domaines fictifs.
 *
 * Requête correspondante : `[{ targets: { "1": "concurrent.ci" }, exclude_targets: ["exemple.ci"], limit: 500,
 * order_by: ["1.rank,desc"], include_subdomains: true, exclude_internal_backlinks: true }]`.
 */

export const INTERSECTION_FIXTURE_TARGET = "concurrent.ci";
export const INTERSECTION_FIXTURE_EXCLUDED = "exemple.ci";

/** `tasks[0].result[0]` : deux domaines sources exploitables, un élément sans domaine (ignoré), un doublon (ignoré). */
export const INTERSECTION_FIXTURE_RESULT = {
  targets: { "1": INTERSECTION_FIXTURE_TARGET },
  total_count: 1250,
  items_count: 4,
  items: [
    {
      domain_intersection: {
        "1": {
          type: "backlinks_domain_intersection",
          target: "WWW.Annuaire-Abidjan.ci",
          rank: 412,
          backlinks: 18,
          first_seen: "2024-03-02 08:10:00 +00:00",
          lost_date: null,
          backlinks_spam_score: 7,
          broken_backlinks: 0,
          broken_pages: 0,
          referring_domains: 3,
          referring_pages: 12,
        },
      },
      summary: { intersections_count: 1 },
    },
    {
      domain_intersection: {
        "1": {
          type: "backlinks_domain_intersection",
          target: "presse-eco.com",
          rank: 655,
          backlinks: 2,
          first_seen: "2025-11-20 00:00:00 +00:00",
          lost_date: null,
          referring_pages: 2,
        },
      },
    },
    { domain_intersection: { "1": { type: "backlinks_domain_intersection", rank: 100 } } },
    { domain_intersection: { "1": { type: "backlinks_domain_intersection", target: "annuaire-abidjan.ci", rank: 1 } } },
  ],
};

/** Enveloppe complète, telle que renvoyée par l'API. */
export function intersectionFixtureResponse(cost: number | undefined = 0.035): { status: number; json: unknown } {
  return {
    status: 200,
    json: {
      version: "0.1.20250101",
      status_code: 20000,
      status_message: "Ok.",
      time: "0.9 sec.",
      cost,
      tasks_count: 1,
      tasks_error: 0,
      tasks: [
        {
          id: "22222222-aaaa-bbbb-cccc-000000000002",
          status_code: 20000,
          status_message: "Ok.",
          time: "0.8 sec.",
          cost,
          result_count: 1,
          path: ["v3", "backlinks", "domain_intersection", "live"],
          data: { api: "backlinks", function: "domain_intersection" },
          result: [INTERSECTION_FIXTURE_RESULT],
        },
      ],
    },
  };
}
