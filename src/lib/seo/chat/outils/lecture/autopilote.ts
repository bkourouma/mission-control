/**
 * Outil de LECTURE de l'autopilote SEO : politique globale, état par site, événements récents.
 *
 * Les services de `src/lib/seo/autopilote/` (`politique.ts`, `authentification.ts`) utilisent le client Prisma global et certains
 * écrivent (`saveGlobalPolicy`, `pauseSite`, `recordAuthSwitch`) ou lisent l'environnement (`config.ts` : jeton de fusion, interrupteur
 * de fusion par variable d'environnement). Ici tout est lu par `ctx.prisma` ; la fusion des réglages reproduit `mergePolicy` (pure).
 * Aucun jeton, aucun chemin protégé détaillé, aucun contenu de rapport : seulement des états et des chiffres.
 */
import { z } from "zod";
import { definirOutil, echec, reussite } from "../contrat";
import {
  AUTOPILOT_EVENT_TYPE_LABELS,
  AUTOPILOT_POLICY_DEFAULTS,
  AUTOPILOT_RULE_LABELS,
  AUTH_MODES,
  EVENT_SEVERITIES,
  NEVER_AUTO_APPROVED_KINDS,
  NEVER_AUTO_APPROVED_SOURCES,
  RESOLVED_AUTH_MODES,
  type AutopilotEventType,
  type AutopilotRule,
} from "@/lib/seo/autopilote/types";
import { arrondi, extrait, filtreSite, iso, listeBornee, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";
import { fenetreTemps, schemaJourPrecis } from "./superviseur";

/** Sites détaillés au plus dans une réponse. */
const SITES_MAX = 60;
/** Sites listés dans la vue multi-sites (le détail complet se lit en visant un site). */
const SITES_COMPACTS_MAX = 12;
const STATUTS_AVEC_PR = ["PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];

/** Liste de textes lue en JSON ; `null` si absente ou illisible (la valeur par défaut s'applique alors). */
function listeJson(brut: string | null | undefined): string[] | null {
  if (typeof brut !== "string") return null;
  try {
    const v: unknown = JSON.parse(brut);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? [...new Set(v as string[])] : null;
  } catch {
    return null;
  }
}

const libelleRegle = (regle: AutopilotRule | null): string | null => (regle ? AUTOPILOT_RULE_LABELS[regle] : null);

export const lireAutopilote = definirOutil({
  nom: "lire_autopilote",
  groupe: "centre-autopilote",
  libelle: "Lecture de l'autopilote SEO",
  description:
    "État de l'autopilote SEO (fusions et approbations seules) : politique globale (interrupteur général, fusions, ce qui est approuvé seul, plafonds, budgets, mode d'authentification IA), " +
    "état de chaque site (autonomie active ou non et pourquoi, fusions actives ou suspendues, dépôt relié, budget du mois consommé en USD, approbations et fusions du jour, PR ouvertes, recommandations dont l'autopilote demande l'attention d'une personne (`recommandationsEnAttente` = motif d'attention posé, quel que soit le statut, comme la liste d'attention de l'autopilote ; ce n'est PAS le nombre de recommandations ouvertes : pour cela, lire_recommandations), dernier état des lieux hebdomadaire) " +
    "et événements récents du journal (approbations, vérifications, fusions, déploiements, retours arrière, plafonds atteints), avec comptes par type. " +
    "À utiliser pour « où en est l'autopilote sur ImmoTopia ? », « l'autopilote a-t-il fusionné quelque chose cette semaine ? », « pourquoi n'approuve-t-il plus ? ». " +
    "Site : null = site de la conversation, sinon tous les sites actifs en lignes compactes (12 au plus, ceux qui demandent attention d'abord) : visez un site pour tout le détail. Période des événements : `jour` précis ou `jours` (7 par défaut, 30 au plus). " +
    "Ne montre jamais de jeton ni de clé ; la variable d'environnement qui peut couper les fusions côté serveur n'est PAS lue ici (seuls les réglages stockés le sont).",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    jour: schemaJourPrecis,
    jours: schemaJours(30, 7),
    gravite: z.enum(EVENT_SEVERITIES).nullable().describe("Ne lister que les événements de cette gravité (INFO, WARNING, CRITICAL) ; null = toutes."),
    limite: schemaLimite(15, 8),
  }),
  resumer: (e) => `Autopilote${e.siteId ? ` du site ${e.siteId}` : ""}`,
  executer: async (e, ctx) => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const maintenant = ctx.maintenant();
    const f = fenetreTemps(maintenant, e.jours, e.jour, 7, 30);
    if (!f) return echec("ENTREES_INVALIDES", "Le jour demandé n'est pas une date valide au format AAAA-MM-JJ.");
    const limite = valeurBornee(e.limite, 8, 15);
    const debutJour = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate()));
    const debutMois = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), 1));
    const finMois = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() + 1, 1));

    const sitesBruts = await ctx.prisma.site.findMany({
      where: portee ? { id: portee } : { archivedAt: null },
      select: { id: true, name: true, domain: true, umamiWebsiteId: true },
      orderBy: { name: "asc" },
      take: SITES_MAX,
    });
    const nbSites = portee ? sitesBruts.length : await ctx.prisma.site.count({ where: { archivedAt: null } });
    const ids = sitesBruts.map((s) => s.id);
    const clesDepot = sitesBruts.map((s) => s.umamiWebsiteId ?? s.id);

    const periodeEvt = { createdAt: { gte: f.du, lt: f.au }, ...filtreSite(portee), ...(e.gravite ? { severity: e.gravite } : {}) };
    const moisRun = { OR: [{ startedAt: { gte: debutMois, lt: finMois } }, { startedAt: null, createdAt: { gte: debutMois, lt: finMois } }] };
    const [politique, surcharges, depots, etats, rapports, pr, attente, evtJour, depenseSites, depenseGlobale, evtListe, evtTotal, evtTypes, evtCout] = await Promise.all([
      ctx.prisma.autopilotPolicy.findUnique({ where: { id: "default" } }),
      ctx.prisma.autopilotSitePolicy.findMany({
        where: { siteId: { in: ids } },
        select: {
          siteId: true,
          enabled: true,
          mergeEnabled: true,
          autoApproveKinds: true,
          autoApproveSources: true,
          autoApprovePriorities: true,
          autoApproveEfforts: true,
          maxApprovalsPerDay: true,
          maxOpenPrs: true,
          maxMergesPerDay: true,
          monthlyBudgetUsd: true,
          weeklyAnalysis: true,
          pausedAt: true,
          pauseReason: true,
          updatedBy: true,
          updatedAt: true,
        },
      }),
      ctx.prisma.projectRepo.findMany({ where: { siteId: { in: clesDepot } }, select: { siteId: true } }),
      ctx.prisma.autopilotSiteState.findMany({
        where: { siteId: { in: ids } },
        select: { siteId: true, lastRankWeek: true, lastGscDate: true, lastCriticalAlertAt: true, lastEventPassAt: true, lastWeeklyReportWeek: true },
      }),
      ctx.prisma.autopilotStatusReport.findMany({
        where: { siteId: { in: ids } },
        orderBy: { generatedAt: "desc" },
        take: Math.max(1, ids.length) * 2,
        select: { siteId: true, weekKey: true, generatedAt: true, publishState: true, publishPrUrl: true },
      }),
      ctx.prisma.seoRecommendation.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: { in: STATUTS_AVEC_PR } }, _count: { _all: true } }),
      ctx.prisma.seoRecommendation.groupBy({
        by: ["siteId"],
        where: { siteId: { in: ids }, autopilotState: { is: { attentionReason: { not: null } } } },
        _count: { _all: true },
      }),
      ctx.prisma.autopilotEvent.groupBy({
        by: ["siteId", "type"],
        where: { siteId: { in: ids }, createdAt: { gte: debutJour }, type: { in: ["AUTO_APPROVED", "MERGED"] } },
        _count: { _all: true },
      }),
      // Même règle que `monthlyAiSpendUsd` (checkAiBudget) et `lire_depenses` : un run compte pour un site s'il porte son id, son identifiant
      // Umami, OU s'il est rattaché à l'une de ses recommandations ; une seule requête avec OU par site, donc aucun run compté deux fois.
      Promise.all(
        sitesBruts.map(async (s) => {
          const cles = [...new Set([s.id, s.umamiWebsiteId ?? s.id])];
          const agg = await ctx.prisma.claudeRun.aggregate({
            where: { AND: [moisRun, { OR: [{ siteId: { in: cles } }, { recommendations: { some: { siteId: s.id } } }] }] },
            _sum: { costUsd: true },
          });
          return [s.id, agg._sum.costUsd ?? 0] as const;
        }),
      ),
      // Total tous sites : jamais montré dans une conversation rattachée à un site.
      portee ? Promise.resolve(null) : ctx.prisma.claudeRun.aggregate({ where: moisRun, _sum: { costUsd: true } }),
      ctx.prisma.autopilotEvent.findMany({
        where: periodeEvt,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limite,
        select: { id: true, createdAt: true, siteId: true, recommendationId: true, type: true, actor: true, rule: true, severity: true, message: true, costUsd: true, prUrl: true },
      }),
      ctx.prisma.autopilotEvent.count({ where: periodeEvt }),
      ctx.prisma.autopilotEvent.groupBy({ by: ["type"], where: periodeEvt, _count: { _all: true } }),
      ctx.prisma.autopilotEvent.aggregate({ where: periodeEvt, _sum: { costUsd: true } }),
    ]);

    // Politique globale : valeurs livrées si aucune ligne n'existe encore.
    const D = AUTOPILOT_POLICY_DEFAULTS;
    const nonApprouveGenres = NEVER_AUTO_APPROVED_KINDS as readonly string[];
    const nonApprouveSources = NEVER_AUTO_APPROVED_SOURCES as readonly string[];
    const g = {
      enabled: politique?.enabled ?? D.enabled,
      mergeEnabled: politique?.mergeEnabled ?? D.mergeEnabled,
      kinds: (listeJson(politique?.autoApproveKinds) ?? [...D.autoApproveKinds]).filter((k) => !nonApprouveGenres.includes(k)),
      sources: (listeJson(politique?.autoApproveSources) ?? [...D.autoApproveSources]).filter((s) => !nonApprouveSources.includes(s)),
      priorities: listeJson(politique?.autoApprovePriorities) ?? [...D.autoApprovePriorities],
      efforts: listeJson(politique?.autoApproveEfforts) ?? [...D.autoApproveEfforts],
      maxApprovalsPerDay: politique?.maxApprovalsPerDay ?? D.maxApprovalsPerDay,
      maxOpenPrs: politique?.maxOpenPrs ?? D.maxOpenPrs,
      maxMergesPerDay: politique?.maxMergesPerDay ?? D.maxMergesPerDay,
      siteMonthlyBudgetUsd: politique?.siteMonthlyBudgetUsd ?? D.siteMonthlyBudgetUsd,
    };
    const modeAuth = politique && (AUTH_MODES as readonly string[]).includes(politique.authMode) ? politique.authMode : D.authMode;
    const modeResolu = politique?.currentAuthMode && (RESOLVED_AUTH_MODES as readonly string[]).includes(politique.currentAuthMode) ? politique.currentAuthMode : null;

    const surchargeDe = new Map(surcharges.map((s) => [s.siteId, s]));
    const depotsLies = new Set(depots.map((d) => d.siteId));
    const etatDe = new Map(etats.map((s) => [s.siteId, s]));
    const rapportDe = new Map<string, (typeof rapports)[number]>();
    for (const r of rapports) if (!rapportDe.has(r.siteId)) rapportDe.set(r.siteId, r);
    const prDe = new Map(pr.map((x) => [x.siteId, x._count._all]));
    const attenteDe = new Map(attente.map((x) => [x.siteId, x._count._all]));
    const jourDe = (siteId: string, type: string) => evtJour.find((x) => x.siteId === siteId && x.type === type)?._count._all ?? 0;
    const depenseDe = new Map<string, number>(depenseSites);

    const sites = sitesBruts.map((s) => {
      const o = surchargeDe.get(s.id) ?? null;
      const depotRelie = depotsLies.has(s.umamiWebsiteId ?? s.id);
      let inactif: AutopilotRule | null = null;
      if (!g.enabled) inactif = "KILL_SWITCH";
      else if (!(o?.enabled ?? true)) inactif = "SITE_DISABLED";
      else if (!depotRelie) inactif = "REPO_NOT_LINKED";
      const suspendue = o?.pausedAt != null;
      const fusionAutorisee = g.mergeEnabled && (o?.mergeEnabled ?? true);
      let fusionInactive: AutopilotRule | null = inactif;
      if (fusionInactive === null) {
        if (!fusionAutorisee) fusionInactive = "MERGE_DISABLED";
        else if (suspendue) fusionInactive = "SITE_PAUSED";
      }
      const plafondSite = o?.monthlyBudgetUsd ?? g.siteMonthlyBudgetUsd;
      const depense = arrondi(depenseDe.get(s.id) ?? 0, 2) ?? 0;
      const etat = etatDe.get(s.id);
      const rapport = rapportDe.get(s.id);
      return {
        siteId: s.id,
        site: s.name,
        domaine: s.domain,
        autonomieActive: inactif === null,
        raisonInactif: inactif,
        raisonInactifLibelle: libelleRegle(inactif),
        fusionsActives: fusionInactive === null,
        raisonFusionsInactives: fusionInactive,
        raisonFusionsInactivesLibelle: libelleRegle(fusionInactive),
        suspendue,
        suspenduDepuis: iso(o?.pausedAt),
        motifSuspension: extrait(o?.pauseReason, 200),
        depotRelie,
        reglagesPropres: o !== null,
        plafonds: {
          approbationsParJour: o?.maxApprovalsPerDay ?? g.maxApprovalsPerDay,
          prOuvertes: o?.maxOpenPrs ?? g.maxOpenPrs,
          fusionsParJour: o?.maxMergesPerDay ?? g.maxMergesPerDay,
          budgetMoisUsd: plafondSite,
        },
        approuveSeul: {
          genres: (listeJson(o?.autoApproveKinds) ?? g.kinds).filter((k) => !nonApprouveGenres.includes(k)),
          sources: (listeJson(o?.autoApproveSources) ?? g.sources).filter((x) => !nonApprouveSources.includes(x)),
          priorites: listeJson(o?.autoApprovePriorities) ?? g.priorities,
          efforts: listeJson(o?.autoApproveEfforts) ?? g.efforts,
        },
        aujourdhui: { approbations: jourDe(s.id, "AUTO_APPROVED"), fusions: jourDe(s.id, "MERGED"), prOuvertes: prDe.get(s.id) ?? 0 },
        budgetMois: { depenseUsd: depense, plafondUsd: plafondSite, restantUsd: arrondi(plafondSite - depense, 2) },
        recommandationsEnAttente: attenteDe.get(s.id) ?? 0,
        analyseHebdomadaire: o?.weeklyAnalysis ?? politique?.weeklyAnalysis ?? D.weeklyAnalysis,
        dernierePriseEnCompte: etat
          ? { semaineRelevePositions: etat.lastRankWeek, jourSearchConsole: etat.lastGscDate, alerteCritique: iso(etat.lastCriticalAlertAt), passageSurEvenement: iso(etat.lastEventPassAt), semaineEtatDesLieux: etat.lastWeeklyReportWeek }
          : null,
        dernierEtatDesLieux: rapport ? { semaine: rapport.weekKey, genereLe: iso(rapport.generatedAt), publication: rapport.publishState, pr: rapport.publishPrUrl } : null,
        modifieLe: iso(o?.updatedAt),
        modifiePar: o?.updatedBy ?? null,
      };
    });

    // Un seul site : tout le détail. Plusieurs sites : lignes compactes, ceux qui demandent de l'attention d'abord (réponse bornée).
    const sitesSortie: Array<Record<string, unknown>> =
      sites.length === 1
        ? sites
        : [...sites]
            .sort((a, b) => b.recommandationsEnAttente - a.recommandationsEnAttente || Number(a.autonomieActive) - Number(b.autonomieActive) || a.site.localeCompare(b.site))
            .slice(0, SITES_COMPACTS_MAX)
            .map((s) => ({
              siteId: s.siteId,
              site: s.site,
              autonomieActive: s.autonomieActive,
              ...(s.raisonInactif ? { raisonInactif: s.raisonInactif } : {}),
              fusionsActives: s.fusionsActives,
              ...(s.raisonFusionsInactives ? { raisonFusionsInactives: s.raisonFusionsInactives } : {}),
              suspendue: s.suspendue,
              approbationsAujourdhui: s.aujourdhui.approbations,
              fusionsAujourdhui: s.aujourdhui.fusions,
              prOuvertes: s.aujourdhui.prOuvertes,
              depenseMoisUsd: s.budgetMois.depenseUsd,
              plafondMoisUsd: s.budgetMois.plafondUsd,
              recommandationsEnAttente: s.recommandationsEnAttente,
            }));
    const evenements = listeBornee(
      evtListe.map((v) => ({
        id: v.id,
        le: iso(v.createdAt),
        siteId: v.siteId,
        recommandationId: v.recommendationId,
        type: v.type,
        libelle: AUTOPILOT_EVENT_TYPE_LABELS[v.type as AutopilotEventType] ?? v.type,
        acteur: v.actor,
        regle: v.rule,
        gravite: v.severity,
        message: extrait(v.message, 140),
        coutUsd: arrondi(v.costUsd, 4),
        pr: v.prUrl,
      })),
      evtTotal,
    );
    const actifs = sites.filter((s) => s.autonomieActive).length;
    const suspendus = sites.filter((s) => s.suspendue).length;
    const enAttente = sites.reduce((n, s) => n + s.recommandationsEnAttente, 0);

    return reussite(
      {
        politique: {
          parDefaut: politique === null,
          interrupteurGeneral: g.enabled,
          fusionsAutoActivees: g.mergeEnabled,
          approuveSeul: { genres: g.kinds, sources: g.sources, priorites: g.priorities, efforts: g.efforts },
          plafondsParSite: { approbationsParJour: g.maxApprovalsPerDay, prOuvertes: g.maxOpenPrs, fusionsParJour: g.maxMergesPerDay, budgetMoisUsd: g.siteMonthlyBudgetUsd },
          budgetGlobal: {
            modeAuthentification: modeAuth,
            modeResolu,
            apiJusquau: politique?.apiUntil ?? D.apiUntil,
            plafondApiMoisUsd: politique?.monthlyBudgetUsd ?? D.monthlyBudgetUsd,
            plafondAbonnementMoisUsd: politique?.subscriptionMonthlyBudgetUsd ?? D.subscriptionMonthlyBudgetUsd,
            depenseMoisToutSitesUsd: depenseGlobale ? arrondi(depenseGlobale._sum.costUsd ?? 0, 2) : null,
            ...(depenseGlobale ? {} : { depenseMoisToutSitesNote: "Total tous sites non montré dans une conversation rattachée à un site (voir budgetMois du site)." }),
          },
          analyseHebdomadaire: politique?.weeklyAnalysis ?? D.weeklyAnalysis,
          modifieeLe: iso(politique?.updatedAt),
          modifieePar: politique?.updatedBy ?? null,
          note: "Le genre EXTERNAL_MANUAL et la source POSITIONS (ou CHAT) ne sont jamais approuvés seuls. Seuls les réglages stockés sont lus, pas les variables d'environnement du serveur.",
        },
        sites: listeBornee(sitesSortie, nbSites),
        evenements: {
          periode: { libelle: f.libelle, du: iso(f.du), au: iso(f.au) },
          parType: Object.fromEntries(evtTypes.map((t) => [t.type, t._count._all])),
          coutUsd: arrondi(evtCout._sum.costUsd ?? 0, 4),
          liste: evenements,
        },
      },
      `Autopilote ${g.enabled ? "activé" : "COUPÉ"}, fusions ${g.mergeEnabled ? "activées" : "coupées"} : ${actifs}/${sites.length} site(s) actif(s), ${suspendus} suspendu(s), ${enAttente} recommandation(s) en attente, ${evtTotal} événement(s) sur la période`,
    );
  },
});
