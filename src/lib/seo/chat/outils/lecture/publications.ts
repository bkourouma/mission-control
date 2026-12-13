/**
 * Outil de LECTURE des publications, mises en ligne et résultats mesurés : `SeoPublication` (articles envoyés vers WordPress),
 * `SeoDeploymentObservation` (contrôle d'une mise en ligne), `SeoOutcome` + `SeoEvidence` (effet mesuré d'une action),
 * `SeoBusinessGoal` / `SeoBusinessFact` (objectifs et faits métier), `SeoCollectionJob` / `SeoCollectionSchedule` (collectes).
 *
 * Lecture par `ctx.prisma` uniquement : aucune vérification en direct, aucune collecte lancée. Jamais lus ni renvoyés : jeton de
 * verrou (`leaseToken`), clé d'unicité des collectes (`activeKey`), charge utile et résultat bruts des collectes, empreinte de
 * contenu, instantanés complets. `SeoOutcome.assessment` contient un jeton de verrou pendant la mesure : seul un objet JSON est
 * interprété, et uniquement ses chiffres (avant / après).
 */
import { z } from "zod";
import { definirOutil, reussite, type ResultatExecution } from "../contrat";
import { arrondi, extrait, iso, lireJson, listeBornee, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee, indexSites, filtreSite } from "./communs";

/** Données renvoyées : un objet compact dont la forme dépend de la vue. */
type Donnees = Record<string, unknown>;

const VUES = ["publications", "observations", "resultats", "objectifs", "collectes"] as const;
type Vue = (typeof VUES)[number];

const LIBELLE_OBSERVATION: Record<string, string> = {
  WAITING: "En attente du déploiement",
  VERIFIED: "Vérifiée : bonne version en ligne",
  UNVERIFIED: "Version en ligne non confirmée",
  REGRESSION: "Régression détectée",
  WORKFLOW_FAILED: "Déploiement en échec",
};

const objet = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const nombre = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const comptes = (lignes: { cle: string; n: number }[]): Record<string, number> => Object.fromEntries(lignes.map((l) => [l.cle, l.n]));

export const lirePublicationsSeo = definirOutil({
  nom: "lire_publications_seo",
  groupe: "redaction-contenu",
  libelle: "Lecture des publications, mises en ligne et résultats",
  description:
    "Cinq vues selon `vue`. 'publications' : articles envoyés vers WordPress (statut PREPARED, VERIFIED, ROLLED_BACK, NEEDS_REVIEW…, date de publication et de vérification, erreur). " +
    "'observations' : contrôle des mises en ligne (commit attendu et observé, état : en attente / vérifiée / non confirmée / régression / échec, constats en échec, dernière vérification) : répond à « cette page est-elle bien en ligne ? ». " +
    "'resultats' : effet MESURÉ d'une action après 7, 14, 28 jours… (clics, impressions, position avant et après, variation, état de la mesure) et preuves retenues pour décider d'une recommandation : répond à « quel a été l'effet de la dernière publication ? ». " +
    "'objectifs' : objectifs business (nom, mesure, cible, valeur par résultat) et faits métier validés (énoncé, source, date de revue, périmé ou non). " +
    "'collectes' : état de la file des collectes (positions, audit, vitesse, visibilité IA…) et de leur planification (active ou non, fréquence, prochaine exécution, dernière erreur). " +
    "Période par défaut 30 jours (publications, observations, résultats, collectes ; non appliquée aux objectifs). `statut` filtre sur le statut ou l'état de la vue. Site : null = site de la conversation, sinon tous les sites. " +
    "Pour retrouver la recommandation derrière un résultat, utilisez ensuite lire_recommandations avec l'identifiant renvoyé.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    vue: z.enum(VUES).describe("Vue demandée : publications, observations, resultats, objectifs ou collectes."),
    statut: z.string().min(1).max(40).nullable().describe("Ne garder que ce statut ou état (valeur exacte en majuscules, ex. VERIFIED, REGRESSION, FAILED, WAITING) ; null = tous."),
    jours: schemaJours(365, 30),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => `Publications et résultats (${e.vue})`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const maintenant = ctx.maintenant();
    const jours = valeurBornee(e.jours, 30, 365);
    const du = new Date(maintenant.getTime() - jours * 86_400_000);
    const limite = valeurBornee(e.limite, 10, 20);
    const porteeSite = filtreSite(portee);
    const sites = await indexSites(ctx);
    const nomSite = (id: string): string | null => sites.get(id)?.nom ?? null;
    const vue: Vue = e.vue;

    if (vue === "publications") {
      const where = { ...porteeSite, updatedAt: { gte: du }, ...(e.statut ? { status: e.statut } : {}) };
      const [lignes, total, parStatut] = await Promise.all([
        ctx.prisma.seoPublication.findMany({
          where,
          orderBy: { updatedAt: "desc" },
          take: limite,
          select: { id: true, siteId: true, documentId: true, postId: true, status: true, previousStatus: true, publishedAt: true, verifiedAt: true, error: true, updatedAt: true },
        }),
        ctx.prisma.seoPublication.count({ where }),
        ctx.prisma.seoPublication.groupBy({ by: ["status"], where: { ...porteeSite, updatedAt: { gte: du } }, _count: { _all: true } }),
      ]);
      const documents = lignes.length
        ? await ctx.prisma.seoWritingDocument.findMany({ where: { id: { in: lignes.map((l) => l.documentId) } }, select: { id: true, title: true, keyword: true }, take: lignes.length })
        : [];
      const parDoc = new Map(documents.map((d) => [d.id, d]));
      return reussite(
        {
          vue,
          periode: { jours, depuis: iso(du) },
          parStatut: comptes(parStatut.map((g) => ({ cle: g.status, n: g._count._all }))),
          publications: listeBornee(
            lignes.map((p) => ({
              id: p.id,
              site: nomSite(p.siteId),
              siteId: p.siteId,
              documentId: p.documentId,
              titre: extrait(parDoc.get(p.documentId)?.title ?? null, 200),
              motCle: extrait(parDoc.get(p.documentId)?.keyword ?? null, 120),
              articleWordpress: p.postId,
              statut: p.status,
              statutAvant: p.previousStatus,
              publieLe: iso(p.publishedAt),
              verifieLe: iso(p.verifiedAt),
              erreur: extrait(p.error, 200),
              modifieLe: iso(p.updatedAt),
            })),
            total,
          ),
        },
        `${total} publication(s) sur ${jours} jours`,
      );
    }

    if (vue === "observations") {
      const where = { ...porteeSite, createdAt: { gte: du }, ...(e.statut ? { state: e.statut } : {}) };
      const [lignes, total, parEtat] = await Promise.all([
        ctx.prisma.seoDeploymentObservation.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: Math.min(limite, 8),
          select: { id: true, siteId: true, repo: true, commitSha: true, state: true, report: true, checkedAt: true, nextCheckAt: true, attempts: true, createdAt: true },
        }),
        ctx.prisma.seoDeploymentObservation.count({ where }),
        ctx.prisma.seoDeploymentObservation.groupBy({ by: ["state"], where: { ...porteeSite, createdAt: { gte: du } }, _count: { _all: true } }),
      ]);
      return reussite(
        {
          vue,
          periode: { jours, depuis: iso(du) },
          parEtat: comptes(parEtat.map((g) => ({ cle: g.state, n: g._count._all }))),
          observations: listeBornee(
            lignes.map((o) => {
              const rapport = objet(lireJson(o.report));
              const constats = Array.isArray(rapport.findings) ? rapport.findings.map(objet) : [];
              const enEchec = constats.filter((c) => c.ok === false);
              const attendu = typeof rapport.shaExpected === "string" ? rapport.shaExpected : o.commitSha;
              const observe = typeof rapport.shaObserved === "string" ? rapport.shaObserved : null;
              return {
                id: o.id,
                site: nomSite(o.siteId),
                siteId: o.siteId,
                depot: extrait(o.repo, 60),
                commit: o.commitSha.slice(0, 12),
                etat: o.state,
                etatLibelle: LIBELLE_OBSERVATION[o.state] ?? o.state,
                commitAttendu: attendu.slice(0, 12),
                commitObserve: observe ? observe.slice(0, 12) : null,
                bonneVersionEnLigne: observe !== null ? observe === attendu : null,
                constatsVerifies: constats.length,
                constatsEnEchec: enEchec.length,
                premiersEchecs: enEchec.slice(0, 2).map((c) => ({ controle: typeof c.check === "string" ? c.check : null, page: extrait(typeof c.url === "string" ? c.url : null, 100), message: extrait(typeof c.message === "string" ? c.message : null, 120) })),
                limite: extrait(typeof rapport.limitation === "string" ? rapport.limitation : null, 120),
                verifieLe: iso(o.checkedAt),
                prochaineVerification: iso(o.nextCheckAt),
                tentatives: o.attempts,
                creeLe: iso(o.createdAt),
              };
            }),
            total,
          ),
        },
        `${total} contrôle(s) de mise en ligne sur ${jours} jours`,
      );
    }

    if (vue === "resultats") {
      const where = { ...porteeSite, createdAt: { gte: du }, ...(e.statut ? { state: e.statut } : {}) };
      const [mesures, total, parEtat, preuves, totalPreuves] = await Promise.all([
        ctx.prisma.seoOutcome.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limite,
          select: { id: true, recommendationId: true, siteId: true, horizonDays: true, state: true, appliedAt: true, dueAt: true, measuredAt: true, assessment: true, createdAt: true },
        }),
        ctx.prisma.seoOutcome.count({ where }),
        ctx.prisma.seoOutcome.groupBy({ by: ["state"], where: { ...porteeSite, createdAt: { gte: du } }, _count: { _all: true } }),
        ctx.prisma.seoEvidence.findMany({
          where: { ...porteeSite, capturedAt: { gte: du } },
          orderBy: { capturedAt: "desc" },
          take: Math.min(limite, 8),
          select: { recommendationId: true, siteId: true, source: true, observedAt: true, hypothesis: true, confidence: true, risk: true, expectedImpact: true, successCriterion: true, eligible: true, blockers: true, capturedAt: true },
        }),
        ctx.prisma.seoEvidence.count({ where: { ...porteeSite, capturedAt: { gte: du } } }),
      ]);
      const idsReco = [...new Set([...mesures.map((m) => m.recommendationId), ...preuves.map((p) => p.recommendationId)])];
      const recos = idsReco.length ? await ctx.prisma.seoRecommendation.findMany({ where: { id: { in: idsReco } }, select: { id: true, title: true }, take: idsReco.length }) : [];
      const titre = new Map(recos.map((r) => [r.id, extrait(r.title, 200)]));
      return reussite(
        {
          vue,
          periode: { jours, depuis: iso(du) },
          parEtat: comptes(parEtat.map((g) => ({ cle: g.state, n: g._count._all }))),
          mesures: listeBornee(
            mesures.map((m) => {
              // `assessment` peut contenir un jeton de verrou pendant la mesure : seul un objet JSON est lu.
              const bilan = objet(lireJson(m.assessment));
              const avant = objet(bilan.baseline);
              const apres = objet(bilan.observed);
              return {
                id: m.id,
                site: nomSite(m.siteId),
                recommandationId: m.recommendationId,
                recommandation: titre.get(m.recommendationId) ?? null,
                horizonJours: m.horizonDays,
                etat: m.state,
                appliqueeLe: iso(m.appliedAt),
                echeance: iso(m.dueAt),
                mesureeLe: iso(m.measuredAt),
                verdict: typeof bilan.state === "string" ? bilan.state : null,
                avant: { clics: nombre(avant.clicks), impressions: nombre(avant.impressions), position: arrondi(nombre(avant.position), 1) },
                apres: { clics: nombre(apres.clicks), impressions: nombre(apres.impressions), position: arrondi(nombre(apres.position), 1) },
                variationClicsPct: arrondi(nombre(bilan.clickChange), 3),
                variationClicsTemoinPct: arrondi(nombre(bilan.controlClickChange), 3),
              };
            }),
            total,
          ),
          preuves: listeBornee(
            preuves.map((p) => {
              const blocages = lireJson(p.blockers);
              return {
                recommandationId: p.recommendationId,
                recommandation: titre.get(p.recommendationId) ?? null,
                site: nomSite(p.siteId),
                source: p.source,
                observeeLe: iso(p.observedAt),
                hypothese: extrait(p.hypothesis, 200),
                confiance: arrondi(p.confidence, 2),
                risque: extrait(p.risk, 100),
                impactAttendu: extrait(p.expectedImpact, 200),
                critereDeReussite: extrait(p.successCriterion, 200),
                eligible: p.eligible,
                blocages: Array.isArray(blocages) ? blocages.length : 0,
                capturee: iso(p.capturedAt),
              };
            }),
            totalPreuves,
          ),
        },
        `${total} mesure(s) d'effet, ${totalPreuves} preuve(s) sur ${jours} jours`,
      );
    }

    if (vue === "objectifs") {
      const [objectifs, nbObjectifs, faits, nbFaits, nbPerimes] = await Promise.all([
        ctx.prisma.seoBusinessGoal.findMany({
          where: porteeSite,
          orderBy: [{ enabled: "desc" }, { updatedAt: "desc" }],
          take: Math.min(limite, 10),
          select: { id: true, siteId: true, name: true, metric: true, targetValue: true, currency: true, country: true, language: true, device: true, pagePath: true, valuePerResult: true, enabled: true, updatedAt: true },
        }),
        ctx.prisma.seoBusinessGoal.count({ where: porteeSite }),
        ctx.prisma.seoBusinessFact.findMany({
          where: porteeSite,
          orderBy: { reviewAt: "asc" },
          take: Math.min(limite, 10),
          select: { id: true, siteId: true, kind: true, statement: true, source: true, validatedAt: true, reviewAt: true },
        }),
        ctx.prisma.seoBusinessFact.count({ where: porteeSite }),
        ctx.prisma.seoBusinessFact.count({ where: { ...porteeSite, reviewAt: { lt: maintenant } } }),
      ]);
      return reussite(
        {
          vue,
          objectifs: listeBornee(
            objectifs.map((o) => ({
              id: o.id,
              site: nomSite(o.siteId),
              nom: extrait(o.name, 100),
              mesure: o.metric,
              cible: o.targetValue,
              devise: o.currency,
              pays: o.country,
              langue: o.language,
              appareil: o.device,
              page: extrait(o.pagePath, 80),
              valeurParResultat: o.valuePerResult,
              actif: o.enabled,
            })),
            nbObjectifs,
          ),
          faits: {
            ...listeBornee(
              faits.map((f) => ({
                id: f.id,
                site: nomSite(f.siteId),
                type: f.kind,
                enonce: extrait(f.statement, 150),
                source: extrait(f.source, 60),
                valideLe: iso(f.validatedAt),
                aRevoirLe: iso(f.reviewAt),
                perime: f.reviewAt.getTime() < maintenant.getTime(),
              })),
              nbFaits,
            ),
            perimes: nbPerimes,
          },
        },
        `${nbObjectifs} objectif(s), ${nbFaits} fait(s) métier dont ${nbPerimes} à revoir`,
      );
    }

    // Collectes.
    const whereJobs = { ...porteeSite, createdAt: { gte: du }, ...(e.statut ? { status: e.statut } : {}) };
    const [jobs, totalJobs, parStatut, planifs, nbPlanifs] = await Promise.all([
      ctx.prisma.seoCollectionJob.findMany({
        where: whereJobs,
        orderBy: { createdAt: "desc" },
        take: Math.min(limite, 12),
        select: { id: true, siteId: true, kind: true, status: true, stage: true, attempts: true, maxAttempts: true, availableAt: true, reservationUsd: true, error: true, createdAt: true, finishedAt: true },
      }),
      ctx.prisma.seoCollectionJob.count({ where: whereJobs }),
      ctx.prisma.seoCollectionJob.groupBy({ by: ["status"], where: { ...porteeSite, createdAt: { gte: du } }, _count: { _all: true } }),
      ctx.prisma.seoCollectionSchedule.findMany({
        where: porteeSite,
        orderBy: [{ enabled: "desc" }, { nextRunAt: "asc" }],
        take: Math.min(limite, 8),
        select: { id: true, siteId: true, kind: true, enabled: true, intervalHours: true, maxCostUsd: true, nextRunAt: true, lastError: true, updatedAt: true },
      }),
      ctx.prisma.seoCollectionSchedule.count({ where: porteeSite }),
    ]);
    return reussite(
      {
        vue,
        periode: { jours, depuis: iso(du) },
        parStatut: comptes(parStatut.map((g) => ({ cle: g.status, n: g._count._all }))),
        collectes: listeBornee(
          jobs.map((j) => ({
            id: j.id,
            site: nomSite(j.siteId),
            type: j.kind,
            statut: j.status,
            etape: j.stage,
            tentatives: j.attempts,
            tentativesMax: j.maxAttempts,
            reservationUsd: arrondi(j.reservationUsd, 4),
            erreur: extrait(j.error, 120),
            creeLe: iso(j.createdAt),
            termineLe: iso(j.finishedAt),
          })),
          totalJobs,
        ),
        planifications: listeBornee(
          planifs.map((p) => ({
            id: p.id,
            site: nomSite(p.siteId),
            type: p.kind,
            active: p.enabled,
            toutesLesHeures: p.intervalHours,
            plafondUsd: arrondi(p.maxCostUsd, 4),
            prochaineExecution: iso(p.nextRunAt),
            derniereErreur: extrait(p.lastError, 120),
          })),
          nbPlanifs,
        ),
      },
      `${totalJobs} collecte(s) sur ${jours} jours, ${nbPlanifs} planification(s)`,
    );
  },
});
