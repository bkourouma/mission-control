/**
 * Outils de LECTURE du plan d'actions SEO : tâches (`SeoTask`) et idées (`SeoIdea`).
 *
 * Lecture par `ctx.prisma` uniquement. Une tâche est « en retard » quand elle n'est pas terminée et que son échéance (AAAA-MM-JJ)
 * est strictement antérieure au jour courant (UTC). La clé de dédoublonnage des idées (`dedupKey`) et le détail chiffré de leur
 * justification ne sont pas lus.
 */
import { z } from "zod";
import { definirOutil, reussite } from "../contrat";
import { arrondi, extrait, filtreSite, indexSites, iso, jourIso, listeBornee, resoudreSite, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";

const STATUTS_TACHE = ["TODO", "DOING", "DONE"] as const;
const PRIORITES_TACHE = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const TYPES_TACHE = ["strategy", "content", "semantic", "technical", "ux", "serp_features", "links", "other"] as const;
const ECHEANCES = ["en_retard", "cette_semaine", "sans_echeance"] as const;
const STATUTS_IDEE = ["NEW", "TASKED", "DISMISSED"] as const;
const PRIORITES_IDEE = ["high", "medium", "low"] as const;
const SOURCES_IDEE = ["audit", "ga4", "gsc", "ranks", "serp", "writing"] as const;
const TYPES_IDEE = ["strategy", "content", "semantic", "technical", "ux", "serp_features", "links"] as const;

const comptes = (lignes: { cle: string | null; n: number }[]): Record<string, number> => Object.fromEntries(lignes.map((l) => [l.cle ?? "inconnu", l.n]));

// ── 1. lire_taches_seo ────────────────────────────────────────

export const lireTachesSeo = definirOutil({
  nom: "lire_taches_seo",
  groupe: "taches-plan",
  libelle: "Lecture du plan d'actions (tâches)",
  description:
    "Plan d'actions SEO : tâches à faire, en cours ou terminées, avec priorité (LOW, NORMAL, HIGH, URGENT), échéance (AAAA-MM-JJ), personne en charge, page et mot-clé visés, origine (idée, problème d'audit, alerte, manuelle). " +
    "À utiliser pour « quelles tâches sont en retard ? », « qu'est-ce qui est urgent cette semaine ? », « où en est le plan d'actions ? ». " +
    "Renvoie les comptes (par statut, par priorité parmi les tâches ouvertes, nombre en retard, terminées sur 30 jours) et une liste bornée triée par échéance. " +
    "Filtres : statut, priorité, échéance (en_retard = échéance dépassée et tâche non terminée ; cette_semaine = échéance dans les 7 prochains jours ; sans_echeance). " +
    "Chaque tâche porte son identifiant (id) et son siteId : ce sont ceux qu'attendent modifier_tache et supprimer_tache (groupe suppressions, via charger_outils) (champs tacheId et siteId). " +
    "Site : null = site de la conversation, sinon tous les sites. Pour les idées qui précèdent les tâches, utilisez lire_idees_seo.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    statut: z.enum(STATUTS_TACHE).nullable().describe("Ne lister que ce statut (TODO, DOING, DONE) ; null = tous les statuts."),
    priorite: z.enum(PRIORITES_TACHE).nullable().describe("Ne lister que cette priorité (LOW, NORMAL, HIGH, URGENT) ; null = toutes."),
    type: z.enum(TYPES_TACHE).nullable().describe("Ne lister que ce type de tâche (strategy, content, semantic, technical, ux, serp_features, links, other) ; null = tous."),
    echeance: z.enum(ECHEANCES).nullable().describe("en_retard (échéance dépassée, non terminée), cette_semaine (échéance dans les 7 jours, non terminée), sans_echeance ; null = pas de filtre d'échéance."),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => `Tâches du plan d'actions${e.echeance ? ` (${e.echeance})` : ""}`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const maintenant = ctx.maintenant();
    const aujourdhui = jourIso(maintenant);
    const dans7 = jourIso(new Date(maintenant.getTime() + 7 * 86_400_000));
    const limite = valeurBornee(e.limite, 10, 20);
    const portee_ = filtreSite(portee);
    const ouvertes = { status: { not: "DONE" } };
    const enRetard = { ...ouvertes, dueDate: { not: null, lt: aujourdhui } };

    const filtreEcheance =
      e.echeance === "en_retard"
        ? enRetard
        : e.echeance === "cette_semaine"
          ? { ...ouvertes, dueDate: { not: null, gte: aujourdhui, lte: dans7 } }
          : e.echeance === "sans_echeance"
            ? { dueDate: null }
            : {};
    const where = { ...portee_, ...filtreEcheance, ...(e.statut ? { status: e.statut } : {}), ...(e.priorite ? { priority: e.priorite } : {}), ...(e.type ? { type: e.type } : {}) };

    const [taches, total, parStatut, parPriorite, nbRetard, nbTermineesRecentes, sites] = await Promise.all([
      ctx.prisma.seoTask.findMany({
        where,
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        take: limite,
        select: { id: true, siteId: true, title: true, description: true, type: true, assignee: true, dueDate: true, priority: true, status: true, completedAt: true, sourceKind: true, page: true, keyword: true, createdAt: true, updatedAt: true },
      }),
      ctx.prisma.seoTask.count({ where }),
      ctx.prisma.seoTask.groupBy({ by: ["status"], where: portee_, _count: { _all: true } }),
      ctx.prisma.seoTask.groupBy({ by: ["priority"], where: { ...portee_, ...ouvertes }, _count: { _all: true } }),
      ctx.prisma.seoTask.count({ where: { ...portee_, ...enRetard } }),
      ctx.prisma.seoTask.count({ where: { ...portee_, status: "DONE", completedAt: { gte: new Date(maintenant.getTime() - 30 * 86_400_000) } } }),
      indexSites(ctx),
    ]);

    const elements = taches.map((t) => {
      const retard = t.status !== "DONE" && t.dueDate !== null && t.dueDate < aujourdhui;
      const joursRetard = retard && t.dueDate ? Math.round((Date.parse(`${aujourdhui}T00:00:00Z`) - Date.parse(`${t.dueDate}T00:00:00Z`)) / 86_400_000) : null;
      return {
        id: t.id,
        siteId: t.siteId,
        site: sites.get(t.siteId)?.nom ?? null,
        titre: extrait(t.title, 120),
        type: t.type,
        description: extrait(t.description, 100),
        statut: t.status,
        priorite: t.priority,
        echeance: t.dueDate,
        enRetard: retard,
        joursDeRetard: joursRetard,
        responsable: extrait(t.assignee, 80),
        origine: t.sourceKind,
        page: extrait(t.page, 100),
        motCle: extrait(t.keyword, 60),
        terminee: iso(t.completedAt),
      };
    });
    return reussite(
      {
        aujourdhui,
        comptes: {
          parStatut: comptes(parStatut.map((g) => ({ cle: g.status, n: g._count._all }))),
          ouvertesParPriorite: comptes(parPriorite.map((g) => ({ cle: g.priority, n: g._count._all }))),
          enRetard: nbRetard,
          terminees30Jours: nbTermineesRecentes,
        },
        taches: listeBornee(elements, total),
      },
      `${total} tâche(s) correspondante(s), ${nbRetard} en retard au total`,
    );
  },
});

// ── 2. lire_idees_seo ─────────────────────────────────────────

export const lireIdeesSeo = definirOutil({
  nom: "lire_idees_seo",
  groupe: "taches-plan",
  libelle: "Lecture des idées d'actions SEO",
  description:
    "Idées d'actions SEO générées à partir des données (audit, Google Analytics, Search Console, positions, résultats Google, rédaction) : titre, type (stratégie, contenu, sémantique, technique, UX, résultats enrichis, liens), " +
    "source, priorité (high, medium, low), statut (NEW = à traiter, TASKED = devenue tâche, DISMISSED = écartée), score d'opportunité (0-100 quand calculé), page et mot-clé visés. " +
    "À utiliser pour « quelles idées n'ont pas encore été traitées ? », « quelles sont les meilleures opportunités ? ». Liste triée par score d'opportunité décroissant puis par date. " +
    "Renvoie aussi les comptes par statut, source et priorité. Chaque idée porte son identifiant (id) et son siteId : ce sont ceux qu'attendent creer_tache_depuis_idee et ecarter_idee_seo (champs ideeId et siteId). Site : null = site de la conversation, sinon tous les sites. Pour les tâches issues des idées, utilisez lire_taches_seo.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    statut: z.enum(STATUTS_IDEE).nullable().describe("Ne lister que ce statut (NEW, TASKED, DISMISSED) ; null = tous."),
    source: z.enum(SOURCES_IDEE).nullable().describe("Ne lister que cette source (audit, ga4, gsc, ranks, serp, writing) ; null = toutes."),
    priorite: z.enum(PRIORITES_IDEE).nullable().describe("Ne lister que cette priorité (high, medium, low) ; null = toutes."),
    type: z.enum(TYPES_IDEE).nullable().describe("Ne lister que ce type d'idée ; null = tous."),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => `Idées d'actions SEO${e.statut ? ` (${e.statut})` : ""}`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const limite = valeurBornee(e.limite, 10, 20);
    const portee_ = filtreSite(portee);
    const where = { ...portee_, ...(e.statut ? { status: e.statut } : {}), ...(e.source ? { source: e.source } : {}), ...(e.priorite ? { priority: e.priorite } : {}), ...(e.type ? { type: e.type } : {}) };
    const [idees, total, parStatut, parSource, parPriorite, sites] = await Promise.all([
      ctx.prisma.seoIdea.findMany({
        where,
        orderBy: [{ opportunityScore: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        take: limite,
        select: { id: true, siteId: true, type: true, source: true, page: true, keyword: true, title: true, priority: true, status: true, opportunityScore: true, createdAt: true, updatedAt: true, lastSeenAt: true },
      }),
      ctx.prisma.seoIdea.count({ where }),
      ctx.prisma.seoIdea.groupBy({ by: ["status"], where: portee_, _count: { _all: true } }),
      ctx.prisma.seoIdea.groupBy({ by: ["source"], where: { ...portee_, status: "NEW" }, _count: { _all: true } }),
      ctx.prisma.seoIdea.groupBy({ by: ["priority"], where: { ...portee_, status: "NEW" }, _count: { _all: true } }),
      indexSites(ctx),
    ]);
    return reussite(
      {
        comptes: {
          parStatut: comptes(parStatut.map((g) => ({ cle: g.status, n: g._count._all }))),
          nouvellesParSource: comptes(parSource.map((g) => ({ cle: g.source, n: g._count._all }))),
          nouvellesParPriorite: comptes(parPriorite.map((g) => ({ cle: g.priority, n: g._count._all }))),
        },
        idees: listeBornee(
          idees.map((i) => ({
            id: i.id,
            siteId: i.siteId,
            site: sites.get(i.siteId)?.nom ?? null,
            titre: extrait(i.title, 120),
            type: i.type,
            source: i.source,
            priorite: i.priority,
            statut: i.status,
            scoreOpportunite: arrondi(i.opportunityScore, 1),
            page: extrait(i.page, 100),
            motCle: extrait(i.keyword, 60),
            creeLe: iso(i.createdAt),
          })),
          total,
        ),
      },
      `${total} idée(s) correspondante(s)`,
    );
  },
});
