/**
 * Outils de lecture « sites » du chat : `lister_sites` (résolution d'un nom en id, état de chaque site) et
 * `lire_vue_ensemble_site` (une page de chiffres : collectes, audit, positions, Search Console, alertes, recommandations).
 *
 * Lecture seule, Prisma injecté (`ctx.prisma`) : aucun service de tableau de bord n'est appelé (ils passent par le client partagé
 * et certains écrivent des caches), les chiffres sont recalculés ici avec les mêmes règles (alertes ouvertes = statut OPEN,
 * mots-clés suivis = TRACKED, jour Search Console = texte AAAA-MM-JJ, appareil « ALL »).
 */
import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { computeIndicators } from "@/lib/seo/rank-metrics-core";
import { UNKNOWN_LOCATION_CODE } from "@/lib/seo/rank-types";
import { definirOutil, echec, reussite } from "../contrat";
import {
  arrondi,
  comptesParEtape,
  extrait,
  iso,
  lireJson,
  listeBornee,
  resoudreSite,
  schemaLimite,
  schemaSiteIdFacultatif,
  STATUTS_OUVERTS,
  valeurBornee,
  variationPct,
} from "./communs";
import { blocPeriode, preparerGsc, totauxContexte } from "./search-console";

/** Semaines de relevés lues pour choisir l'appareil et le lieu (comme `loadSiteRankBlocks` : 14 semaines depuis la dernière). */
const SEMAINES_BLOC = 14;
/** Plafonds de lecture des mots-clés suivis et des relevés (comme `loadSiteRankBlocks`) : au-delà, les chiffres de positions sont partiels. */
const MOTS_CLES_MAX = 5000;
const RELEVES_MAX = 60_000;

const LIMITE_SITES_DEFAUT = 30;
const LIMITE_SITES_MAX = 100;

function listeDeTextes(valeur: unknown, max: number): string[] {
  if (!Array.isArray(valeur)) return [];
  return valeur
    .filter((v): v is string => typeof v === "string")
    .slice(0, max)
    .map((v) => extrait(v, 150) ?? "");
}

// ── lister_sites ──────────────────────────────────────────────

export const listerSites = definirOutil({
  nom: "lister_sites",
  groupe: "noyau",
  libelle: "Liste des sites",
  description:
    "Liste les sites suivis par le tableau de bord SEO : id, nom, domaine, dossier, dépôt GitHub relié (nom, branche, PR ouvertes, CI), " +
    "archivé ou non, services reliés (Search Console, GA4, Umami : oui/non), état de préparation du site (qualification, blocages) et " +
    "nombre d'alertes SEO ouvertes. C'est L'OUTIL à appeler en premier pour retrouver l'id d'un site à partir de son nom ou de son domaine " +
    "(« ImmoTopia », « cliniquepro ») : l'id renvoyé sert de `siteId` à tous les autres outils. `recherche` filtre sur le nom ou le domaine " +
    "(texte libre court, null = tous). Les sites archivés sont masqués par défaut (`inclureArchives`). Quand la conversation est rattachée " +
    "à un site, seul ce site est listé. Dans une conversation générale, renvoie aussi `dossiers` (dossiers de classement des sites : id, nom, nombre de sites archivés compris) : " +
    "l'id d'un dossier est le dossierId qu'attend supprimer_dossier_sites (groupe suppressions, via charger_outils), et chaque site porte son dossierId. Réponse bornée : `total` donne le nombre réel, `tronque` indique s'il en reste.",
  genre: "LECTURE",
  schema: z.object({
    recherche: z.string().min(1).max(80).nullable().describe("Texte cherché dans le nom ou le domaine du site (insensible à la casse) ; null = tous les sites."),
    inclureArchives: z.boolean().nullable().describe("true = inclut aussi les sites archivés ; null ou false = sites actifs seulement."),
    limite: schemaLimite(LIMITE_SITES_MAX, LIMITE_SITES_DEFAUT),
  }),
  resumer: (e) => (e.recherche ? `Liste des sites contenant « ${extrait(e.recherche, 40)} »` : "Liste des sites"),
  executer: async (e, ctx) => {
    const limite = valeurBornee(e.limite, LIMITE_SITES_DEFAUT, LIMITE_SITES_MAX);
    const recherche = e.recherche?.trim() ?? "";
    const where = {
      ...(ctx.siteId ? { id: ctx.siteId } : {}),
      ...(e.inclureArchives ? {} : { archivedAt: null }),
      ...(recherche ? { OR: [{ name: { contains: recherche } }, { domain: { contains: recherche } }] } : {}),
    };
    const [sites, total] = await Promise.all([
      ctx.prisma.site.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: limite,
        select: {
          id: true,
          name: true,
          domain: true,
          archivedAt: true,
          gscProperty: true,
          ga4PropertyId: true,
          umamiWebsiteId: true,
          folderId: true,
          folder: { select: { name: true } },
        },
      }),
      ctx.prisma.site.count({ where }),
    ]);
    // Les dossiers sont communs à tous les sites et leurs noms peuvent nommer un autre site : jamais dans une conversation de site.
    const dossiers =
      ctx.siteId === null
        ? (await ctx.prisma.siteFolder.findMany({ orderBy: [{ position: "asc" }, { id: "asc" }], take: 100, select: { id: true, name: true, _count: { select: { sites: true } } } })).map((f) => ({
            id: f.id,
            nom: extrait(f.name, 80),
            nombreSites: f._count.sites,
          }))
        : null;
    const ids = sites.map((s) => s.id);
    // Clé du pont site -> dépôt : l'identifiant Umami du site s'il en a un, sinon son id (même règle que keywordSiteKey).
    const cles = [...new Set(sites.flatMap((s) => [s.id, s.umamiWebsiteId].filter((x): x is string => !!x)))];

    const [depots, preparations, alertes] =
      ids.length === 0
        ? [[], [], []]
        : await Promise.all([
            ctx.prisma.projectRepo.findMany({
              where: { siteId: { in: cles } },
              select: { siteId: true, fullName: true, defaultBranch: true, openPrs: true, ciStatus: true, syncedAt: true },
              take: 200,
            }),
            ctx.prisma.seoSiteReadiness.findMany({
              where: { siteId: { in: ids } },
              select: { siteId: true, checkedAt: true, technology: true, blockers: true, chainVerifiedAt: true },
              take: 200,
            }),
            ctx.prisma.seoAlert.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: "OPEN" }, _count: { _all: true } }),
          ]);
    const depotParCle = new Map(depots.flatMap((d) => (d.siteId ? [[d.siteId, d] as const] : [])));
    const preparationParSite = new Map(preparations.map((p) => [p.siteId, p]));
    const alertesParSite = new Map(alertes.map((a) => [a.siteId, a._count._all]));

    const elements = sites.map((s) => {
      const depot = depotParCle.get(s.umamiWebsiteId ?? s.id) ?? depotParCle.get(s.id) ?? null;
      const prep = preparationParSite.get(s.id) ?? null;
      const blocages = prep ? listeDeTextes(lireJson(prep.blockers), 50) : [];
      return {
        id: s.id,
        nom: s.name,
        domaine: s.domain,
        // Le nom d'un dossier de sites est global et peut nommer un autre site : masqué dans une conversation de site.
        dossier: ctx.siteId === null ? (s.folder?.name ?? null) : null,
        dossierId: ctx.siteId === null ? s.folderId : null,
        archive: s.archivedAt !== null,
        depotGithub: depot
          ? { nom: depot.fullName, brancheParDefaut: depot.defaultBranch, prOuvertes: depot.openPrs, ci: depot.ciStatus, releveLe: iso(depot.syncedAt) }
          : null,
        services: { searchConsole: !!s.gscProperty, ga4: !!s.ga4PropertyId, umami: !!s.umamiWebsiteId },
        alertesSeoOuvertes: alertesParSite.get(s.id) ?? 0,
        preparation: prep
          ? {
              verifieLe: iso(prep.checkedAt),
              technologie: extrait(prep.technology, 60),
              nombreBlocages: blocages.length,
              blocages: blocages.slice(0, 3),
              chaineVerifieeLe: iso(prep.chainVerifiedAt),
            }
          : null,
      };
    });
    const liste = listeBornee(elements, total);
    const avecAlertes = elements.filter((s) => s.alertesSeoOuvertes > 0).length;
    return reussite(
      { total: liste.total, affiches: liste.affiches, tronque: liste.tronque, sites: liste.elements, ...(dossiers ? { dossiers } : {}), filtres: { recherche: recherche || null, inclureArchives: !!e.inclureArchives } },
      `${liste.total} site(s)${liste.tronque ? `, ${liste.affiches} affichés` : ""}, ${avecAlertes} avec des alertes ouvertes`,
    );
  },
});


// ── lire_vue_ensemble_site ────────────────────────────────────

const JOURS_RECENTS = 28;

export const lireVueEnsembleSite = definirOutil({
  nom: "lire_vue_ensemble_site",
  groupe: "noyau",
  libelle: "Vue d'ensemble d'un site",
  description:
    "Une page de chiffres sur UN site : dernières collectes Search Console et GA4 (dernier succès, dernier échec), dernier audit technique " +
    "(score de santé et d'optimisation, erreurs), positions Google (mots-clés suivis, en hausse, en baisse, position moyenne et celle de la semaine précédente, `placesGagneesPositionMoyenne` = précédente moins actuelle, positif = le site monte, `top3` / `top10` = mots-clés classés dans les 3 / 10 premiers, semaine du relevé, appareil et lieu choisis comme sur l'écran ; `positions.releves.tronque` = true : plus de 5 000 mots-clés ou 60 000 lignes de relevés, chiffres partiels), " +
    "Search Console (les 28 jours de l'ÉCRAN du site contre les 28 précédents : dates exactes `periode` / `periodePrecedente`, `donneesJusquau`, clics, impressions, CTR et position moyenne, variation en %, `note` de retard ou de collecte arrêtée ; " +
    "filtrée par pages si le site ne suit qu'un sous-dossier ou une URL : voir `portee` ; `avertissementPortee` : agrégat par page absent = totaux de la propriété ENTIÈRE, au plus 5 000 pages comptées (totaux sous-estimés au-delà) ; sans jour stocké sur la période précédente, ses totaux et variations valent null, pas 0), alertes SEO ouvertes par gravité " +
    "et recommandations du superviseur par ÉTAPE de l'écran (à décider, en cours, prêt à fusionner, terminé, rejeté/résolu/en échec ; `ouvertes` = les trois premières), avec le détail par statut et par genre des ouvertes. " +
    "À utiliser pour « comment va tel site ? » avant d'approfondir avec les outils spécialisés. `siteId` : id d'un site (voir lister_sites) ; null = site de la conversation. " +
    "L'indice de VISIBILITÉ (part des clics) et le trafic estimé ne sont PAS dans cet outil : les lire avec lire_indice_visibilite (groupe positions-mots-cles, via charger_outils). " +
    "Aucune donnée n'est collectée : ce sont les dernières valeurs enregistrées (une valeur absente = null).",
  genre: "LECTURE",
  schema: z.object({ siteId: schemaSiteIdFacultatif }),
  resumer: (e) => `Vue d'ensemble du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx) => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const fiche = await ctx.prisma.site.findUnique({ where: { id: site.id }, select: { umamiWebsiteId: true, gscProperty: true, ga4PropertyId: true, country: true } });
    if (!fiche) return echec("INTROUVABLE", "Aucun site ne porte cet identifiant : utilisez lister_sites pour retrouver le bon.");

    // Période, portée et pages : les mêmes que l'écran du site (voir periodeGsc dans communs.ts).
    const gsc = await preparerGsc(ctx.prisma, site.id, ctx.maintenant(), JOURS_RECENTS);

    const [dernierSuccesGsc, dernierEchecGsc, dernierSuccesGa4, dernierEchecGa4, audit, nbMotsSuivis, alertes, recosParStatutTous, recosParGenre, actuel, precedentBrut, positions] =
      await Promise.all([
        ctx.prisma.seoSyncRun.findFirst({ where: { siteId: site.id, source: "GSC", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { finishedAt: true, startedAt: true, rangeTo: true, rowCount: true } }),
        ctx.prisma.seoSyncRun.findFirst({ where: { siteId: site.id, source: "GSC", status: "FAILED" }, orderBy: { startedAt: "desc" }, select: { startedAt: true, error: true } }),
        ctx.prisma.seoSyncRun.findFirst({ where: { siteId: site.id, source: "GA4", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { finishedAt: true, startedAt: true, rangeTo: true, rowCount: true } }),
        ctx.prisma.seoSyncRun.findFirst({ where: { siteId: site.id, source: "GA4", status: "FAILED" }, orderBy: { startedAt: "desc" }, select: { startedAt: true, error: true } }),
        ctx.prisma.siteAudit.findFirst({
          where: { siteId: site.id, status: "SUCCESS" },
          orderBy: { startedAt: "desc" },
          select: { id: true, finishedAt: true, healthScore: true, optimizationScore: true, errorCount: true, warningCount: true, noticeCount: true, pagesCrawled: true },
        }),
        ctx.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "TRACKED" } }),
        ctx.prisma.seoAlert.groupBy({ by: ["severity"], where: { siteId: site.id, status: "OPEN" }, _count: { _all: true } }),
        ctx.prisma.seoRecommendation.groupBy({ by: ["status"], where: { siteId: site.id }, _count: { _all: true } }),
        ctx.prisma.seoRecommendation.groupBy({ by: ["kind"], where: { siteId: site.id, status: { in: [...STATUTS_OUVERTS] } }, _count: { _all: true } }),
        totauxContexte(ctx.prisma, site.id, gsc, gsc.periode.courante),
        gsc.periode.precedente ? totauxContexte(ctx.prisma, site.id, gsc, gsc.periode.precedente) : Promise.resolve(null),
        lirePositionsEcran(ctx.prisma, site.id, fiche.country),
      ]);

    // Période précédente sans AUCUN jour stocké : pas de totaux précédents ni de variation (null), comme l'écran (`prev.size > 0`).
    const precedent = precedentBrut !== null && precedentBrut.jours > 0 ? precedentBrut : null;
    const clicsA = actuel.clics;
    const impA = actuel.impressions;
    const parGravite: Record<string, number> = { critical: 0, warning: 0, info: 0 };
    for (const a of alertes) parGravite[a.severity] = (parGravite[a.severity] ?? 0) + a._count._all;
    const totalAlertes = Object.values(parGravite).reduce((s, n) => s + n, 0);

    const parStatutTous = Object.fromEntries(recosParStatutTous.map((g) => [g.status, g._count._all]));
    const { parEtape, ouvertes } = comptesParEtape(parStatutTous);
    const parStatutOuvert = Object.fromEntries(Object.entries(parStatutTous).filter(([statut]) => STATUTS_OUVERTS.includes(statut)));
    const genres = Object.fromEntries(recosParGenre.map((g) => [g.kind, g._count._all]));

    const collecte = (succes: typeof dernierSuccesGsc, echecRun: typeof dernierEchecGsc, reliee: boolean) => ({
      reliee,
      dernierSucces: succes ? { le: iso(succes.finishedAt ?? succes.startedAt), jusquAu: succes.rangeTo, lignes: succes.rowCount } : null,
      dernierEchec: echecRun ? { le: iso(echecRun.startedAt), erreur: extrait(echecRun.error, 200) } : null,
    });

    return reussite(
      {
        site: { id: site.id, nom: site.nom, domaine: site.domaine, archive: site.archive },
        collectes: {
          searchConsole: collecte(dernierSuccesGsc, dernierEchecGsc, !!fiche.gscProperty),
          ga4: collecte(dernierSuccesGa4, dernierEchecGa4, !!fiche.ga4PropertyId),
        },
        dernierAudit: audit
          ? {
              id: audit.id,
              termineLe: iso(audit.finishedAt),
              scoreSante: arrondi(audit.healthScore, 1),
              scoreOptimisation: arrondi(audit.optimizationScore, 1),
              erreurs: audit.errorCount,
              avertissements: audit.warningCount,
              remarques: audit.noticeCount,
              pagesExplorees: audit.pagesCrawled,
            }
          : null,
        positions: { motsClesSuivis: nbMotsSuivis, ...positions },
        searchConsole: {
          ...blocPeriode(gsc),
          joursAvecDonnees: actuel.jours,
          clics: clicsA,
          clicsPrecedents: precedent ? precedent.clics : null,
          variationClicsPct: precedent ? variationPct(clicsA, precedent.clics) : null,
          impressions: impA,
          impressionsPrecedentes: precedent ? precedent.impressions : null,
          variationImpressionsPct: precedent ? variationPct(impA, precedent.impressions) : null,
          ctrPct: actuel.ctrPct,
          ctrPrecedentPct: precedent ? precedent.ctrPct : null,
          positionMoyenne: actuel.position,
          positionMoyennePrecedente: precedent ? precedent.position : null,
        },
        alertesSeoOuvertes: { total: totalAlertes, parGravite },
        recommandationsOuvertes: { total: ouvertes, parStatut: parStatutOuvert, parGenre: genres, parEtape },
      },
      `${site.nom} : ${totalAlertes} alerte(s) ouverte(s), ${ouvertes} recommandation(s) ouverte(s), ${nbMotsSuivis} mot(s)-clé(s) suivi(s)`,
    );
  },
});

/**
 * Positions comme le bloc « Visibilité et positions » de l'écran (`loadSiteRankBlocks`) : mots-clés suivis (TRACKED), 14 semaines depuis
 * la dernière ; appareil du relevé le plus récent (mobile par défaut, « desktop » seulement s'il est le seul à cette semaine) ; lieu du
 * pays du site s'il a des relevés, sinon le plus fréquent ; seuls les mots-clés du lieu retenu comptent. Lecture par `ctx.prisma`.
 */
async function lirePositionsEcran(prisma: PrismaClient, siteId: string, pays: string): Promise<Record<string, unknown>> {
  const vide = {
    appareil: null as string | null,
    lieu: null as { code: number; estLieuDuSite: boolean } | null,
    semaineReleve: null as string | null,
    semainePrecedente: null as string | null,
    motsClesClasses: 0,
    positionMoyenne: null as number | null,
    positionMoyenneAvecNonClasses: null as number | null,
    nonClasses: 0,
    top3: 0,
    top10: 0,
    positionMoyennePrecedente: null as number | null,
    placesGagneesPositionMoyenne: null as number | null,
    releves: { tronque: false, lus: 0, plafond: RELEVES_MAX, motsClesLus: 0, motsClesPlafond: MOTS_CLES_MAX } as Record<string, unknown>,
    enHausse: 0,
    enBaisse: 0,
    stables: 0,
  };
  const derniere = (await prisma.seoRankCheck.aggregate({ where: { siteId, ...READABLE_CHECK }, _max: { weekStart: true } }))._max.weekStart ?? null;
  if (derniere === null) return vide;
  const debut = new Date(Date.parse(derniere) - 7 * (SEMAINES_BLOC - 1) * 86_400_000).toISOString().slice(0, 10);
  const [mots, lignes] = await Promise.all([
    prisma.seoKeyword.findMany({ where: { seoSiteId: siteId, status: "TRACKED" }, select: { id: true, locationCode: true }, take: MOTS_CLES_MAX }),
    prisma.seoRankCheck.findMany({
      where: { siteId, weekStart: { gte: debut }, keyword: { status: "TRACKED" }, ...READABLE_CHECK },
      select: { keywordId: true, device: true, locationCode: true, weekStart: true, position: true, status: true, depthRead: true },
      orderBy: { weekStart: "desc" },
      take: RELEVES_MAX,
    }),
  ]);
  // Plafonds atteints = lecture partielle : le signaler dans la sortie (comme l'écran, qui lit les mêmes plafonds).
  const releves = {
    tronque: mots.length >= MOTS_CLES_MAX || lignes.length >= RELEVES_MAX,
    lus: lignes.length,
    plafond: RELEVES_MAX,
    motsClesLus: mots.length,
    motsClesPlafond: MOTS_CLES_MAX,
  };
  const videAvecReleves = { ...vide, releves };
  if (lignes.length === 0) return videAvecReleves;
  const lieuSite = locationCodeForCountry(pays) ?? UNKNOWN_LOCATION_CODE;
  const motsParId = new Map(mots.map((m) => [m.id, m.locationCode ?? lieuSite]));
  // Même choix d'appareil, de lieu et de semaine que l'écran ; les non mesurés sont retirés ensuite, et comptés.
  const rows = lignes.filter((l) => motsParId.has(l.keywordId));
  if (rows.length === 0) return videAvecReleves;

  let recent = "";
  const appareilsRecents = new Set<string>();
  for (const l of rows) {
    if (l.weekStart > recent) {
      recent = l.weekStart;
      appareilsRecents.clear();
    }
    if (l.weekStart === recent) appareilsRecents.add(l.device);
  }
  const appareil = appareilsRecents.size === 1 && appareilsRecents.has("desktop") ? "desktop" : "mobile";
  const rowsAppareil = rows.filter((l) => l.device === appareil);
  const compte = new Map<number, number>();
  for (const l of rowsAppareil) compte.set(l.locationCode, (compte.get(l.locationCode) ?? 0) + 1);
  const lieu = compte.has(lieuSite) ? lieuSite : ([...compte.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? lieuSite);
  const points = rowsAppareil.filter((l) => l.locationCode === lieu && motsParId.get(l.keywordId) === lieu);

  const semaines = [...new Set(points.map((p) => p.weekStart))].sort().reverse();
  if (semaines.length === 0) return { ...videAvecReleves, appareil, lieu: { code: lieu, estLieuDuSite: lieu === lieuSite } };
  const parSemaine = (semaine: string) => {
    const carte = new Map<string, number | null>();
    for (const p of points) {
      if (p.weekStart !== semaine || measureCheck(p) === "unknown") continue;
      const avant = carte.get(p.keywordId);
      if (avant === undefined || (p.position !== null && (avant === null || p.position < avant))) carte.set(p.keywordId, p.position);
    }
    return carte;
  };
  const courante = parSemaine(semaines[0]);
  const precedente = semaines[1] ? parSemaine(semaines[1]) : new Map<string, number | null>();
  let hausse = 0;
  let baisse = 0;
  let stables = 0;
  for (const [id, pos] of courante) {
    const avant = precedente.get(id);
    if (pos === null || avant === undefined || avant === null) continue;
    if (pos < avant) hausse += 1;
    else if (pos > avant) baisse += 1;
    else stables += 1;
  }
  const nonMesures = new Set(points.filter((p) => p.weekStart === semaines[0] && !courante.has(p.keywordId)).map((p) => p.keywordId)).size;
  const mesure = courante.size > 0;
  const indicateurs = computeIndicators([...courante.values()].map((position) => ({ position, volume: null, demand: null })));
  // Position moyenne de la semaine précédente (même règle que l'actuelle) et places gagnées = précédente - actuelle (positif = le site monte).
  const positionPrecedente = semaines[1]
    ? computeIndicators([...precedente.values()].map((position) => ({ position, volume: null, demand: null }))).observedAveragePosition
    : null;
  const gain =
    typeof positionPrecedente === "number" && typeof indicateurs.observedAveragePosition === "number"
      ? Math.round((positionPrecedente - indicateurs.observedAveragePosition) * 10) / 10
      : null;
  return {
    appareil,
    lieu: { code: lieu, estLieuDuSite: lieu === lieuSite },
    semaineReleve: semaines[0],
    semainePrecedente: semaines[1] ?? null,
    motsClesClasses: mesure ? indicateurs.ranked : null,
    ...(nonMesures > 0 ? { motsClesNonMesures: nonMesures } : {}),
    positionMoyenne: indicateurs.observedAveragePosition,
    positionMoyenneAvecNonClasses: indicateurs.averagePosition,
    nonClasses: mesure ? indicateurs.unrankedCount : null,
    top3: mesure ? indicateurs.top3 : null,
    top10: mesure ? indicateurs.top10 : null,
    positionMoyennePrecedente: positionPrecedente,
    placesGagneesPositionMoyenne: gain,
    releves,
    enHausse: hausse,
    enBaisse: baisse,
    stables,
  };
}
