/**
 * Outils de lecture « dépenses » du chat : `lire_depenses` (IA, DataForSEO, Claude sur une période) et `lire_plafonds`
 * (plafonds en vigueur et consommation du mois). Lecture seule, Prisma injecté, tout en dollars.
 *
 * Les services existants (`getAiSpend`, `loadCodeLimits`, `loadAuthContext`…) passent par le client Prisma partagé, certains écrivent
 * (journal, bascule de mode) ou lisent l'environnement : les mêmes règles sont donc recalculées ici par Prisma, avec les constantes
 * pures des services (valeurs par défaut des plafonds).
 *
 * Règles de comptage reprises des écrans :
 * - dépense IA = somme de `SeoAiSpend.costUsd` ; DataForSEO = somme de `DataForSeoSpend.costUsd` (mois AAAA-MM UTC) ;
 * - Claude = `ClaudeRun.costUsd` (date du run : `startedAt`, à défaut `createdAt`) ; mode API = runs `API` et runs sans mode,
 *   abonnement = runs `SUBSCRIPTION` (valeur au tarif API : rien n'est facturé) ;
 * - `SeoActionRun.costUsd` n'est PAS ajouté : c'est le coût du run Claude déjà compté dans `ClaudeRun`.
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_MONTHLY_CAP_USD_VALUE, MAX_MONTHLY_CAP_USD_VALUE, readMonthlyCapUsd } from "@/lib/dataforseo/caps";
import { AUTOPILOT_POLICY_DEFAULTS } from "@/lib/seo/autopilote/types";
import { DEFAULT_AI_MONTHLY_CAP_USD } from "@/lib/seo/ai/types";
import { SUPERVISOR_DEFAULT_MAX_OPEN_PRS, SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD } from "@/lib/seo/superviseur/types";
import { definirOutil, reussite } from "../contrat";
import { DEFAULT_CHAT_MONTHLY_CAP_USD } from "../../types";
import { arrondi, iso, jourIso, resoudreSite, schemaJours, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";

const JOURS_DEFAUT = 30;
const JOURS_MAX = 366;
/** Au-delà, pas de série journalière (trop longue) : une série par mois suffit. */
const JOURS_SERIE_JOUR_MAX = 62;
const LIGNES_MAX = 30_000;

const usd = (n: number | null | undefined): number => arrondi(n ?? 0, 4) ?? 0;
const mois = (d: Date): string => d.toISOString().slice(0, 7);
const debutMois = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const ajouter = (carte: Record<string, number>, cle: string, valeur: number): void => {
  carte[cle] = (carte[cle] ?? 0) + valeur;
};
const arrondirCarte = (carte: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(carte).map(([k, v]) => [k, usd(v)]));

/** Filtre « date du run » d'un `ClaudeRun` : `startedAt`, à défaut `createdAt`. */
function dateRun(du: Date, au: Date) {
  const plage = { gte: du, lte: au };
  return { OR: [{ startedAt: plage }, { startedAt: null, createdAt: plage }] };
}

/** Clés par lesquelles un run Claude est rattaché à un site : son id et son identifiant Umami. */
async function clesDuSite(prisma: PrismaClient, siteId: string): Promise<string[]> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true } });
  return [...new Set([siteId, ...(site?.umamiWebsiteId ? [site.umamiWebsiteId] : [])])];
}

// ── lire_depenses ─────────────────────────────────────────────

export const lireDepenses = definirOutil({
  nom: "lire_depenses",
  groupe: "reglages-depenses",
  libelle: "Dépenses sur une période",
  description:
    "Dépenses en DOLLARS sur une période (défaut : 30 derniers jours, max 366), à utiliser pour « combien ça a coûté cette semaine / ce mois ? ». " +
    "Trois postes : IA (OpenRouter : par usage dont `chat` = cette discussion, par modèle, par site), DataForSEO (relevés de positions, recherche de " +
    "mots-clés, concurrents ; par service) et Claude Code (runs du superviseur et de l'autopilote : par genre de run, en mode API facturé et en mode " +
    "abonnement valorisé au tarif API mais non facturé). Renvoie le total FACTURÉ (IA + DataForSEO + Claude en mode API), le total valorisé " +
    "(abonnement compris) et une série par jour (période de 62 jours ou moins) ou par mois. `siteId` : limite l'IA et Claude à un site (voir lister_sites) ; " +
    "DataForSEO n'est pas ventilé par site et n'est alors pas renvoyé ; null = tous les sites (ou le site de la conversation). Pour les plafonds et " +
    "ce qu'il reste, utiliser lire_plafonds.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    jours: schemaJours(JOURS_MAX, JOURS_DEFAUT),
  }),
  resumer: (e) => `Dépenses des ${valeurBornee(e.jours, JOURS_DEFAUT, JOURS_MAX)} derniers jours`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    const site = portee ? await resoudreSite(ctx, portee) : null;
    if (site && !site.ok) return site.echec;
    const jours = valeurBornee(e.jours, JOURS_DEFAUT, JOURS_MAX);
    const au = ctx.maintenant();
    const du = new Date(Date.UTC(au.getUTCFullYear(), au.getUTCMonth(), au.getUTCDate()) - (jours - 1) * 86_400_000);
    const serieParJour = jours <= JOURS_SERIE_JOUR_MAX;
    const cles = portee ? await clesDuSite(ctx.prisma, portee) : [];

    const whereIa = { createdAt: { gte: du, lte: au }, ...(portee ? { siteId: portee } : {}) };
    const whereDfs = { createdAt: { gte: du, lte: au } };
    const whereClaude = {
      AND: [dateRun(du, au), { costUsd: { not: null } }, ...(portee ? [{ OR: [{ siteId: { in: cles } }, { recommendations: { some: { siteId: portee } } }] }] : [])],
    };

    const [ia, iaParUsage, iaParModele, iaParSite, iaParMois, dfsTotal, dfsParService, dfsParMois, runs, runsTotal] = await Promise.all([
      ctx.prisma.seoAiSpend.aggregate({ where: whereIa, _sum: { costUsd: true, inputTokens: true, outputTokens: true }, _count: { _all: true } }),
      ctx.prisma.seoAiSpend.groupBy({ by: ["usage"], where: whereIa, _sum: { costUsd: true }, _count: { _all: true } }),
      ctx.prisma.seoAiSpend.groupBy({ by: ["model"], where: whereIa, _sum: { costUsd: true }, _count: { _all: true }, orderBy: { _sum: { costUsd: "desc" } }, take: 8 }),
      portee ? Promise.resolve([]) : ctx.prisma.seoAiSpend.groupBy({ by: ["siteId"], where: whereIa, _sum: { costUsd: true }, orderBy: { _sum: { costUsd: "desc" } }, take: 10 }),
      ctx.prisma.seoAiSpend.groupBy({ by: ["month"], where: whereIa, _sum: { costUsd: true } }),
      portee ? Promise.resolve(null) : ctx.prisma.dataForSeoSpend.aggregate({ where: whereDfs, _sum: { costUsd: true }, _count: { _all: true } }),
      portee ? Promise.resolve([]) : ctx.prisma.dataForSeoSpend.groupBy({ by: ["service"], where: whereDfs, _sum: { costUsd: true }, _count: { _all: true }, orderBy: { _sum: { costUsd: "desc" } }, take: 15 }),
      portee ? Promise.resolve([]) : ctx.prisma.dataForSeoSpend.groupBy({ by: ["month"], where: whereDfs, _sum: { costUsd: true } }),
      ctx.prisma.claudeRun.findMany({ where: whereClaude, select: { kind: true, authMode: true, costUsd: true, startedAt: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: LIGNES_MAX }),
      ctx.prisma.claudeRun.count({ where: whereClaude }),
    ]);

    // Séries par jour (période courte) : lignes bornées, le total reste exact car il vient des agrégats.
    const parJour: Record<string, { ia: number; dataForSeo: number; claudeApi: number; claudeAbonnement: number }> = {};
    const jourDe = (d: Date) => (parJour[jourIso(d)] ??= { ia: 0, dataForSeo: 0, claudeApi: 0, claudeAbonnement: 0 });
    let serieComplete = true;
    if (serieParJour) {
      const [lignesIa, lignesDfs] = await Promise.all([
        ctx.prisma.seoAiSpend.findMany({ where: whereIa, select: { createdAt: true, costUsd: true }, orderBy: { createdAt: "desc" }, take: LIGNES_MAX + 1 }),
        portee ? Promise.resolve([]) : ctx.prisma.dataForSeoSpend.findMany({ where: whereDfs, select: { createdAt: true, costUsd: true }, orderBy: { createdAt: "desc" }, take: LIGNES_MAX + 1 }),
      ]);
      if (lignesIa.length > LIGNES_MAX || lignesDfs.length > LIGNES_MAX) serieComplete = false;
      for (const l of lignesIa.slice(0, LIGNES_MAX)) jourDe(l.createdAt).ia += l.costUsd;
      for (const l of lignesDfs.slice(0, LIGNES_MAX)) jourDe(l.createdAt).dataForSeo += l.costUsd;
    }

    const claudeParGenre: Record<string, number> = {};
    let claudeApi = 0;
    let claudeAbonnement = 0;
    for (const r of runs) {
      const cout = r.costUsd ?? 0;
      const date = r.startedAt ?? r.createdAt;
      const abonnement = r.authMode === "SUBSCRIPTION";
      if (abonnement) claudeAbonnement += cout;
      else claudeApi += cout;
      ajouter(claudeParGenre, r.kind, cout);
      if (serieParJour) jourDe(date)[abonnement ? "claudeAbonnement" : "claudeApi"] += cout;
    }
    const claudeTronque = runsTotal > runs.length;

    const iaTotal = ia._sum.costUsd ?? 0;
    const dfs = dfsTotal?._sum.costUsd ?? 0;
    const totalFacture = iaTotal + dfs + claudeApi;
    const totalValorise = totalFacture + claudeAbonnement;

    // Série par mois (périodes longues) : IA et DataForSEO exacts (agrégats), Claude calculé sur les runs lus.
    const parMoisMap: Record<string, { ia: number; dataForSeo: number; claudeApi: number; claudeAbonnement: number }> = {};
    const moisDe = (m: string) => (parMoisMap[m] ??= { ia: 0, dataForSeo: 0, claudeApi: 0, claudeAbonnement: 0 });
    for (const g of iaParMois) moisDe(g.month).ia += g._sum.costUsd ?? 0;
    for (const g of dfsParMois) moisDe(g.month).dataForSeo += g._sum.costUsd ?? 0;
    for (const r of runs) {
      const m = mois(r.startedAt ?? r.createdAt);
      moisDe(m)[r.authMode === "SUBSCRIPTION" ? "claudeAbonnement" : "claudeApi"] += r.costUsd ?? 0;
    }
    const arrondirLigne = (l: { ia: number; dataForSeo: number; claudeApi: number; claudeAbonnement: number }) => ({
      iaUsd: usd(l.ia),
      dataForSeoUsd: usd(l.dataForSeo),
      claudeApiUsd: usd(l.claudeApi),
      claudeAbonnementValoriseUsd: usd(l.claudeAbonnement),
    });

    const donnees = {
      periode: { jours, du: jourIso(du), au: jourIso(au) },
      portee: site && site.ok ? { siteId: site.site.id, nom: site.site.nom } : null,
      totalFactureUsd: usd(totalFacture),
      totalValoriseUsd: usd(totalValorise),
      ia: {
        totalUsd: usd(iaTotal),
        appels: ia._count._all,
        jetonsEntree: ia._sum.inputTokens ?? 0,
        jetonsSortie: ia._sum.outputTokens ?? 0,
        parUsageUsd: Object.fromEntries(iaParUsage.map((g) => [g.usage, usd(g._sum.costUsd)])),
        chatUsd: usd(iaParUsage.find((g) => g.usage === "chat")?._sum.costUsd),
        parModele: iaParModele.map((g) => ({ modele: g.model, usd: usd(g._sum.costUsd), appels: g._count._all })),
        parSite: iaParSite.map((g) => ({ siteId: g.siteId, usd: usd(g._sum.costUsd) })),
      },
      dataForSeo: portee
        ? { disponible: false, remarque: "Les dépenses DataForSEO ne sont pas ventilées par site : interrogez sans siteId (hors conversation rattachée à un site)." }
        : {
            disponible: true,
            totalUsd: usd(dfs),
            requetes: dfsTotal?._count._all ?? 0,
            parServiceUsd: dfsParService.map((g) => ({ service: g.service, usd: usd(g._sum.costUsd), requetes: g._count._all })),
          },
      claude: {
        runsComptes: runs.length,
        runsTotal,
        tronque: claudeTronque,
        modeApiFactureUsd: usd(claudeApi),
        modeAbonnementValoriseUsd: usd(claudeAbonnement),
        parGenreUsd: arrondirCarte(claudeParGenre),
      },
      ...(serieParJour
        ? { parJour: Object.entries(parJour).sort(([a], [b]) => (a < b ? -1 : 1)).map(([jour, l]) => ({ jour, ...arrondirLigne(l) })), serieJournaliereComplete: serieComplete }
        : { parMois: Object.entries(parMoisMap).sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, l]) => ({ mois: m, ...arrondirLigne(l) })) }),
      generePar: iso(au),
    };
    return reussite(donnees, `${usd(totalFacture)} $ facturés sur ${jours} jour(s) (IA ${usd(iaTotal)} $, DataForSEO ${usd(dfs)} $, Claude API ${usd(claudeApi)} $)`);
  },
});

// ── lire_plafonds ─────────────────────────────────────────────

const niveau = (consomme: number, plafond: number): "ok" | "alerte" | "atteint" => (!(plafond > 0) || consomme >= plafond ? "atteint" : consomme >= plafond * 0.8 ? "alerte" : "ok");

/** « consommé / plafond / reste » d'un plafond, en dollars. */
function ligne(consomme: number, plafond: number) {
  return { consommeUsd: usd(consomme), plafondUsd: usd(plafond), resteUsd: usd(Math.max(0, plafond - consomme)), niveau: niveau(consomme, plafond) };
}

/**
 * Plafond sur une consommation TOUS SITES : dans une conversation rattachée à un site, le total consommé (et le reste, qui le révèle)
 * est masqué ; le plafond et le niveau (ok / alerte / atteint) restent.
 */
function ligneGlobale(restreint: boolean, consomme: number, plafond: number) {
  const l = ligne(consomme, plafond);
  return restreint ? { ...l, consommeUsd: null, resteUsd: null } : l;
}

export const lirePlafonds = definirOutil({
  nom: "lire_plafonds",
  groupe: "reglages-depenses",
  libelle: "Plafonds de dépense et consommation du mois",
  description:
    "Plafonds de dépense EN VIGUEUR et consommation du mois en cours, en dollars, sous la forme consommé / plafond / reste / niveau (ok, alerte dès 80 %, atteint) : " +
    "plafond IA mensuel (OpenRouter), plafond propre à cette discussion (usage `chat`, valeur par défaut 10 $ tant qu'aucun plafond n'est réglé), " +
    "DataForSEO (consommé du mois et plafond RÉEL du serveur, celui de l'écran Dépenses : variable DATAFORSEO_MONTHLY_CAP_USD, sinon 50 $ par défaut ; `source` l'indique), " +
    "autopilote (budget mensuel de Claude en mode API et en mode abonnement, budget par site, limites de PR ouvertes, d'approbations et de fusions par jour, " +
    "mode d'authentification et date de bascule) et, si un site est visé, le budget et les PR du superviseur pour ce site. À utiliser pour « où en est le " +
    "plafond du chat ? » ou « peut-on encore lancer des actions payantes ? ». `siteId` : id d'un site (voir lister_sites) pour ajouter la partie site ; " +
    "null = site de la conversation s'il y en a un, sinon partie globale seulement.",
  genre: "LECTURE",
  schema: z.object({ siteId: schemaSiteIdFacultatif }),
  resumer: (e) => `Plafonds de dépense${e.siteId ? ` du site ${e.siteId}` : ""}`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    const site = portee ? await resoudreSite(ctx, portee) : null;
    if (site && !site.ok) return site.echec;
    // Conversation rattachée à un site : les totaux « tous sites » ne sortent pas (voir ligneGlobale).
    const restreint = portee !== null;
    const maintenant = ctx.maintenant();
    const moisCourant = mois(maintenant);
    const debut = debutMois(maintenant);
    const dateMoisRun = dateRun(debut, maintenant);

    const [reglages, iaMois, iaChatMois, dfsMois, politique, runsApi, runsAbonnement] = await Promise.all([
      ctx.prisma.seoAiSettings.findUnique({ where: { id: 1 }, select: { monthlyCapUsd: true, chatMonthlyCapUsd: true } }),
      ctx.prisma.seoAiSpend.aggregate({ where: { month: moisCourant }, _sum: { costUsd: true }, _count: { _all: true } }),
      ctx.prisma.seoAiSpend.aggregate({ where: { month: moisCourant, usage: "chat" }, _sum: { costUsd: true }, _count: { _all: true } }),
      ctx.prisma.dataForSeoSpend.aggregate({ where: { month: moisCourant }, _sum: { costUsd: true }, _count: { _all: true } }),
      ctx.prisma.autopilotPolicy.findUnique({
        where: { id: "default" },
        select: {
          enabled: true, mergeEnabled: true, maxApprovalsPerDay: true, maxOpenPrs: true, maxMergesPerDay: true, siteMonthlyBudgetUsd: true,
          monthlyBudgetUsd: true, subscriptionMonthlyBudgetUsd: true, authMode: true, apiUntil: true, currentAuthMode: true, authSwitchedAt: true,
        },
      }),
      ctx.prisma.claudeRun.aggregate({ where: { AND: [dateMoisRun, { OR: [{ authMode: "API" }, { authMode: null }] }] }, _sum: { costUsd: true }, _count: { _all: true } }),
      ctx.prisma.claudeRun.aggregate({ where: { AND: [dateMoisRun, { authMode: "SUBSCRIPTION" }] }, _sum: { costUsd: true }, _count: { _all: true } }),
    ]);

    const D = AUTOPILOT_POLICY_DEFAULTS;
    const pol = {
      enabled: politique?.enabled ?? D.enabled,
      mergeEnabled: politique?.mergeEnabled ?? D.mergeEnabled,
      maxApprovalsPerDay: politique?.maxApprovalsPerDay ?? D.maxApprovalsPerDay,
      maxOpenPrs: politique?.maxOpenPrs ?? D.maxOpenPrs,
      maxMergesPerDay: politique?.maxMergesPerDay ?? D.maxMergesPerDay,
      siteMonthlyBudgetUsd: politique?.siteMonthlyBudgetUsd ?? D.siteMonthlyBudgetUsd,
      monthlyBudgetUsd: politique?.monthlyBudgetUsd ?? D.monthlyBudgetUsd,
      subscriptionMonthlyBudgetUsd: politique?.subscriptionMonthlyBudgetUsd ?? D.subscriptionMonthlyBudgetUsd,
      authMode: politique?.authMode ?? D.authMode,
      apiUntil: politique?.apiUntil ?? D.apiUntil,
    };

    const capIa = reglages?.monthlyCapUsd ?? DEFAULT_AI_MONTHLY_CAP_USD;
    const capChat = reglages?.chatMonthlyCapUsd ?? DEFAULT_CHAT_MONTHLY_CAP_USD;
    const capDfs = readMonthlyCapUsd();
    // Variable présente ET valide (même règle que `readMonthlyCapUsd`) : une valeur réglée à 50 reste « réglage du serveur ».
    const brutCapDfs = (process.env.DATAFORSEO_MONTHLY_CAP_USD ?? "").trim();
    const capDfsRegle = /^\d+(\.\d+)?$/.test(brutCapDfs) && Number(brutCapDfs) > 0 && Number(brutCapDfs) <= MAX_MONTHLY_CAP_USD_VALUE;

    // Partie site (budget du superviseur, PR ouvertes, plafonds propres du site).
    let partieSite: Record<string, unknown> | null = null;
    if (site && site.ok) {
      const fiche = await ctx.prisma.site.findUnique({ where: { id: site.site.id }, select: { id: true, umamiWebsiteId: true } });
      const cle = fiche?.umamiWebsiteId ?? site.site.id;
      const cles = [...new Set([site.site.id, ...(fiche?.umamiWebsiteId ? [fiche.umamiWebsiteId] : [])])];
      const [surcharge, pilote, runsSite, actionsCode, prOuvertes] = await Promise.all([
        ctx.prisma.autopilotSitePolicy.findUnique({ where: { siteId: site.site.id }, select: { enabled: true, mergeEnabled: true, maxOpenPrs: true, maxApprovalsPerDay: true, maxMergesPerDay: true, monthlyBudgetUsd: true, pausedAt: true, pauseReason: true } }),
        ctx.prisma.seoAutopilot.findUnique({ where: { siteId: cle }, select: { enabled: true, maxOpenPrs: true, monthlyBudgetUsd: true, lastRunAt: true } }),
        ctx.prisma.claudeRun.aggregate({
          where: { AND: [dateMoisRun, { OR: [{ siteId: { in: cles } }, { recommendations: { some: { siteId: site.site.id } } }] }] },
          _sum: { costUsd: true },
        }),
        ctx.prisma.seoActionRun.aggregate({
          where: { kind: "CODE", status: { not: "RUNNING" }, finishedAt: { gte: debut }, recommendation: { siteId: site.site.id } },
          _sum: { costUsd: true },
        }),
        ctx.prisma.seoRecommendation.count({ where: { siteId: site.site.id, kind: "CODE", status: { in: ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"] } } }),
      ]);
      const budgetSite = surcharge?.monthlyBudgetUsd ?? pol.siteMonthlyBudgetUsd;
      const budgetSuperviseur = pilote?.monthlyBudgetUsd ?? SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD;
      const maxPrSuperviseur = pilote?.maxOpenPrs ?? SUPERVISOR_DEFAULT_MAX_OPEN_PRS;
      partieSite = {
        site: { id: site.site.id, nom: site.site.nom },
        budgetIaDuSite: { ...ligne(runsSite._sum.costUsd ?? 0, budgetSite), source: surcharge?.monthlyBudgetUsd != null ? "reglage du site" : "politique globale" },
        superviseurCode: {
          budget: { ...ligne(actionsCode._sum.costUsd ?? 0, budgetSuperviseur), source: pilote ? "pilote automatique du site" : "valeur par defaut du superviseur" },
          prOuvertes: { occupees: prOuvertes, maximum: maxPrSuperviseur, reste: Math.max(0, maxPrSuperviseur - prOuvertes) },
          remarque: "Budget du superviseur = coût des exécutions de code terminées ce mois (le coût des runs encore en cours s'y ajoute côté serveur).",
        },
        piloteAutomatique: pilote ? { actif: pilote.enabled, budgetMensuelUsd: usd(pilote.monthlyBudgetUsd), derniereAnalyse: iso(pilote.lastRunAt) } : null,
        autopilote: surcharge
          ? {
              actifPourLeSite: surcharge.enabled,
              fusionsActives: surcharge.mergeEnabled,
              prOuvertesMax: surcharge.maxOpenPrs ?? pol.maxOpenPrs,
              approbationsParJourMax: surcharge.maxApprovalsPerDay ?? pol.maxApprovalsPerDay,
              fusionsParJourMax: surcharge.maxMergesPerDay ?? pol.maxMergesPerDay,
              suspenduDepuis: iso(surcharge.pausedAt),
            }
          : null,
      };
    }

    const iaTotal = iaMois._sum.costUsd ?? 0;
    const chatTotal = iaChatMois._sum.costUsd ?? 0;
    const dfsTotal = dfsMois._sum.costUsd ?? 0;
    const apiTotal = runsApi._sum.costUsd ?? 0;
    const abonnementTotal = runsAbonnement._sum.costUsd ?? 0;
    const niveaux = [ligne(iaTotal, capIa).niveau, ligne(chatTotal, capChat).niveau, ligne(apiTotal, pol.monthlyBudgetUsd).niveau];

    return reussite(
      {
        mois: moisCourant,
        iaMensuel: { ...ligneGlobale(restreint, iaTotal, capIa), appels: iaMois._count._all, source: reglages ? "reglage enregistre" : "valeur par defaut du code" },
        chat: {
          ...ligneGlobale(restreint, chatTotal, capChat),
          appels: restreint ? null : iaChatMois._count._all,
          source: reglages?.chatMonthlyCapUsd != null ? "reglage enregistre" : "valeur par defaut du code",
          remarque: "Dépense de l'usage `chat` ; elle compte aussi dans le plafond IA mensuel.",
        },
        dataForSeo: {
          consommeUsd: restreint ? null : usd(dfsTotal),
          requetes: restreint ? null : dfsMois._count._all,
          plafondUsd: capDfs,
          resteSurPlafondUsd: restreint ? null : usd(Math.max(0, capDfs - dfsTotal)),
          plafondParDefautDuCodeUsd: DEFAULT_MONTHLY_CAP_USD_VALUE,
          source: capDfsRegle ? "reglage du serveur" : "valeur par defaut du code",
          remarque: "Plafond lu comme l'écran Dépenses (variable DATAFORSEO_MONTHLY_CAP_USD du serveur ; valeur absente ou invalide : 50 $ par défaut).",
        },
        autopilote: {
          actif: pol.enabled,
          fusionsAutomatiquesActives: pol.mergeEnabled,
          modeAuthentification: pol.authMode,
          modeResoluDernier: politique?.currentAuthMode ?? null,
          basculeApiVersAbonnementLe: pol.apiUntil,
          budgetClaudeModeApi: { ...ligneGlobale(restreint, apiTotal, pol.monthlyBudgetUsd), runs: restreint ? null : runsApi._count._all },
          budgetClaudeModeAbonnement: { ...ligneGlobale(restreint, abonnementTotal, pol.subscriptionMonthlyBudgetUsd), runs: restreint ? null : runsAbonnement._count._all, remarque: "Valeur au tarif API : garde-fou, rien n'est facturé." },
          budgetParSiteUsd: usd(pol.siteMonthlyBudgetUsd),
          limitesParSite: { prOuvertes: pol.maxOpenPrs, approbationsParJour: pol.maxApprovalsPerDay, fusionsParJour: pol.maxMergesPerDay },
          source: politique ? "politique enregistree" : "valeurs par defaut du code",
        },
        ...(partieSite ? { siteVise: partieSite } : {}),
      },
      restreint
        ? `Mois ${moisCourant} : plafonds IA ${usd(capIa)} $, chat ${usd(capChat)} $, Claude API ${usd(pol.monthlyBudgetUsd)} $ (consommation tous sites masquée)${niveaux.includes("atteint") ? " (un plafond est atteint)" : ""}`
        : `Mois ${moisCourant} : IA ${usd(iaTotal)}/${usd(capIa)} $, chat ${usd(chatTotal)}/${usd(capChat)} $, Claude API ${usd(apiTotal)}/${usd(pol.monthlyBudgetUsd)} $${niveaux.includes("atteint") ? " (un plafond est atteint)" : ""}`,
    );
  },
});
