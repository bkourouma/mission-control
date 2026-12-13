/**
 * Outil de lecture `lire_trafic_site` : trafic d'un site SEO à partir de ce qui est STOCKÉ — sessions organiques GA4
 * (`Ga4DailyPage`) et totaux Search Console (`GscDay`). Aucun appel à Google ni à Umami. Jours = textes AAAA-MM-JJ.
 *
 * GA4 ne stocke que les sessions venues de la recherche organique (tous moteurs) par page d'arrivée et par jour : ce ne sont PAS
 * toutes les visites du site (voir `lire_visites_sites_suivis` pour ce qui est stocké sur les autres sources).
 */
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import { daysBetween, GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import { matchesLandingPath } from "@/lib/seo/scope-filter";
import { definirOutil, echec, reussite } from "../contrat";
import { arrondi, extrait, FUSEAU_GSC, indexSites, jourIso, listeBornee, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee, variationPct } from "./communs";
import { blocPeriode, lirePortee, preparerGsc, totauxContexte, type Fenetre } from "./search-console";

/** Nombre maximal de pages d'arrivée GA4 retenues pour une portée restreinte. */
const PAGES_GA4_MAX = 5000;

const JOURS_DEFAUT = 28;
const JOURS_MAX = 90;
const LIMITE_DEFAUT = 10;
const LIMITE_MAX = 25;
/** Au-delà de ce retard (en jours), la collecte d'une source est dite arrêtée (`DATA_END_STALE_DAYS` de l'écran). */
const RETARD_COLLECTE_ARRETEE = 3;

/** Période UNIQUE du trafic, identique à l'écran Trafic (`resolveTrafficPeriodWithEnd`, `src/lib/seo/traffic.ts`). */
export interface PeriodeTrafic {
  courante: Fenetre;
  precedente: Fenetre;
  jours: number;
  /** Fin théorique : jour du Pacifique moins le retard Search Console (`GSC_LAG_DAYS`). */
  finTheorique: string;
  /** Dernier jour Search Console importé (appareil « ALL »), ou null. */
  dernierJourGsc: string | null;
  /** Dernier jour GA4 connu : le plus récent entre la dernière ligne et la fin de plage de la dernière collecte réussie, ou null. */
  dernierJourGa4: string | null;
  /** Source dont le dernier jour a fixé la fin (Search Console d'abord, à défaut GA4) ; null si la période n'a pas été décalée. */
  sourceFin: "GSC" | "GA4" | null;
  /** Vrai : période décalée pour finir au dernier jour importé. */
  decalee: boolean;
  /** Vrai : collecte arrêtée (plus de 3 jours de retard) ; la période garde sa fin théorique. */
  arretee: boolean;
}

/**
 * Même règle que l'écran Trafic (`resolveTrafficPeriodWithEnd`, traffic.ts ≈ l.441-460) pour une durée en jours : fin théorique = jour du
 * Pacifique moins `GSC_LAG_DAYS` ; fin ramenée au dernier jour Search Console, à défaut GA4 (`latestGa4Day`), si le retard est normal ;
 * collecte arrêtée (plus de 3 jours) = période non décalée. UNE période pour toutes les sources. Lecture seule, `prisma` injecté.
 */
export async function periodeTrafic(prisma: Pick<PrismaClient, "ga4DailyPage" | "gscDay" | "seoSyncRun">, siteId: string, maintenant: Date, jours: number): Promise<PeriodeTrafic> {
  const [ga4, gsc, run] = await Promise.all([
    prisma.ga4DailyPage.aggregate({ where: { siteId }, _max: { date: true } }),
    prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _max: { date: true } }),
    prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { rangeTo: true } }),
  ]);
  const derniereLigneGa4 = ga4._max.date ?? null;
  // Jour GA4 connu (`latestGa4Day` de l'écran) : sans aucune ligne GA4, GA4 n'est pas disponible.
  const dernierJourGa4 = derniereLigneGa4 && run?.rangeTo && run.rangeTo > derniereLigneGa4 ? run.rangeTo : derniereLigneGa4;
  const dernierJourGsc = gsc._max.date ?? null;
  const finTheorique = shiftDays(todayIso(maintenant, FUSEAU_GSC), -GSC_LAG_DAYS);
  const courante: Fenetre = { from: shiftDays(finTheorique, -(jours - 1)), to: finTheorique };
  const precedente: Fenetre = { from: shiftDays(courante.from, -jours), to: shiftDays(courante.from, -1) };
  const fenetres = shiftWindowsToDataEnd(courante, precedente, dernierJourGsc ?? dernierJourGa4);
  return {
    courante: fenetres.current,
    precedente: fenetres.previous ?? precedente,
    jours,
    finTheorique,
    dernierJourGsc,
    dernierJourGa4,
    sourceFin: fenetres.dataEnd.capped ? (dernierJourGsc ? "GSC" : "GA4") : null,
    decalee: fenetres.dataEnd.capped,
    arretee: fenetres.stale,
  };
}

const schema = z.object({
  siteId: schemaSiteIdFacultatif,
  jours: schemaJours(JOURS_MAX, JOURS_DEFAUT).describe(`Durée de la période en jours (1 à ${JOURS_MAX}) ; null = ${JOURS_DEFAUT}.`),
  limite: schemaLimite(LIMITE_MAX, LIMITE_DEFAUT).describe(`Nombre de pages d'arrivée les plus visitées (1 à ${LIMITE_MAX}) ; null = ${LIMITE_DEFAUT}.`),
});

export const lireTraficSite = definirOutil({
  nom: "lire_trafic_site",
  groupe: "trafic-audit",
  libelle: "Lecture du trafic d'un site",
  description:
    "Trafic d'un site SEO à partir des données stockées : sessions ORGANIQUES GA4 (tous moteurs de recherche, pas toutes les visites) par jour sur la période (28 jours par défaut, 90 au plus), " +
    "UNE seule période pour GA4 et Search Console, la même que l'écran Trafic (`periode` : dates exactes, `sourceFin` = source dont le dernier jour importé a fixé la fin, `collecteArretee`) ; " +
    "sans aucun jour stocké sur la période précédente, ses totaux et la variation valent null (pas 0) ; GA4 : `dernierJourImporte`. " +
    "total et variation par rapport à la période précédente de même durée, conversions, pages d'arrivée les plus visitées ; plus le résumé Search Console (clics, impressions, CTR en %, position moyenne). " +
    "`visitesParJour` = liste [jour, sessions] (jours sans ligne omis = 0). Les derniers jours GA4 / Search Console arrivent avec 1 à 3 jours de retard (`donneesJusquau`). " +
    "Le bloc Search Console utilise la MÊME période que l'écran du site et que lire_search_console (dates exactes, `note`, `collecteArretee`). " +
    "Si le site ne suit qu'un sous-dossier ou une URL (`portee`), GA4 et Search Console sont filtrés par pages comme l'écran ; `avertissementPortee` signale tout écart. " +
    "Pour le détail des requêtes Google, utilisez lire_search_console ; pour la question « combien de visites ce mois-ci » sur toutes sources, voir aussi lire_visites_sites_suivis. Aucun appel externe n'est fait.",
  genre: "LECTURE",
  schema,
  resumer: (e) => `Trafic du site ${e.siteId ?? "de la conversation"} sur ${e.jours ?? JOURS_DEFAUT} jours`,
  executer: async (e, ctx) => {
    const site = await resoudreSite(ctx, e.siteId);
    if (!site.ok) return site.echec;
    const jours = valeurBornee(e.jours, JOURS_DEFAUT, JOURS_MAX);
    const limite = valeurBornee(e.limite, LIMITE_DEFAUT, LIMITE_MAX);
    const prisma = ctx.prisma;
    const id = site.site.id;
    const siteCourt = { id, nom: site.site.nom, domaine: site.site.domaine };

    // ── Période UNIQUE, comme l'écran Trafic (voir periodeTrafic) ──
    const pt = await periodeTrafic(prisma, id, ctx.maintenant(), jours);
    const dernierGa4 = pt.dernierJourGa4;
    const cur = pt.courante;
    const prev = pt.precedente;
    const nomSource = pt.sourceFin === "GSC" ? "Search Console" : "GA4";
    const noteGlobale = pt.arretee
      ? `Collecte ${pt.dernierJourGsc === null ? "GA4" : "Search Console"} apparemment arrêtée : dernier jour importé ${pt.dernierJourGsc ?? dernierGa4}. La période n'est pas ramenée à ce jour (les jours suivants sont sans donnée).`
      : pt.decalee
        ? `Période ramenée au dernier jour importé (${pt.sourceFin === "GSC" ? pt.dernierJourGsc : dernierGa4}) : ${nomSource} livre ses chiffres avec quelques jours de retard.`
        : null;

    // Portée du site (sous-dossier / URL) : l'écran filtre aussi les chemins GA4 (`matchesLandingPath`) ; même règle ici.
    const { portee, regle } = await lirePortee(prisma, id);
    let pagesGa4: string[] | null = null;
    let noteGa4Portee: string | null = null;
    if (regle && dernierGa4 !== null) {
      const candidates = await prisma.ga4DailyPage.groupBy({
        by: ["landingPage"],
        where: { siteId: id, date: { gte: prev.from, lte: cur.to } },
        _sum: { sessions: true },
        orderBy: [{ _sum: { sessions: "desc" } }, { landingPage: "asc" }],
        take: PAGES_GA4_MAX + 1,
      });
      pagesGa4 = candidates.map((g) => g.landingPage).filter((p) => matchesLandingPath(p, regle)).slice(0, PAGES_GA4_MAX);
      if (candidates.length > PAGES_GA4_MAX) noteGa4Portee = `Portée du site : plus de ${PAGES_GA4_MAX} pages d'arrivée, seules les plus visitées sont comptées (totaux légèrement sous-estimés).`;
    }
    const filtrePagesGa4 = pagesGa4 ? { landingPage: { in: pagesGa4 } } : {};

    let ga4: Record<string, unknown>;
    if (dernierGa4 === null) {
      ga4 = { disponible: false, note: "Aucune donnée GA4 stockée pour ce site (propriété GA4 non reliée ou aucune synchronisation réussie)." };
    } else {
      const [parJour, precedentParJour, pages] = await Promise.all([
        prisma.ga4DailyPage.groupBy({ by: ["date"], where: { siteId: id, date: { gte: cur.from, lte: cur.to }, ...filtrePagesGa4 }, _sum: { sessions: true, conversions: true }, orderBy: { date: "asc" }, take: JOURS_MAX + 5 }),
        prisma.ga4DailyPage.groupBy({ by: ["date"], where: { siteId: id, date: { gte: prev.from, lte: prev.to }, ...filtrePagesGa4 }, _sum: { sessions: true, conversions: true }, orderBy: { date: "asc" }, take: JOURS_MAX + 5 }),
        prisma.ga4DailyPage.groupBy({
          by: ["landingPage"],
          where: { siteId: id, date: { gte: cur.from, lte: cur.to }, ...filtrePagesGa4 },
          _sum: { sessions: true, conversions: true },
          orderBy: [{ _sum: { sessions: "desc" } }, { landingPage: "asc" }],
          take: limite + 1,
        }),
      ]);
      const sessions = parJour.reduce((n, j) => n + (j._sum.sessions ?? 0), 0);
      const conversions = parJour.reduce((n, j) => n + (j._sum.conversions ?? 0), 0);
      // Période précédente sans AUCUN jour stocké : pas de totaux ni de variation (null), comme l'écran (jamais « 0 »).
      const aPrecedent = precedentParJour.length > 0;
      const sessionsPrec = precedentParJour.reduce((n, j) => n + (j._sum.sessions ?? 0), 0);
      const conversionsPrec = precedentParJour.reduce((n, j) => n + (j._sum.conversions ?? 0), 0);
      const ecartFin = dernierGa4 < cur.to ? daysBetween(dernierGa4, cur.to, false) : 0;
      const meilleur = parJour.reduce<{ date: string; sessions: number } | null>((m, j) => ((j._sum.sessions ?? 0) > (m?.sessions ?? -1) ? { date: j.date, sessions: j._sum.sessions ?? 0 } : m), null);
      ga4 = {
        disponible: true,
        donneesJusquau: dernierGa4,
        dernierJourImporte: dernierGa4,
        portee,
        avertissementPortee: noteGa4Portee,
        note:
          ecartFin > RETARD_COLLECTE_ARRETEE
            ? `La collecte GA4 semble arrêtée : dernier jour importé ${dernierGa4} (les jours suivants de la période sont sans donnée).`
            : ecartFin > 0
              ? `GA4 n'a pas encore importé les ${ecartFin} dernier(s) jour(s) de la période (dernier jour importé ${dernierGa4}) : GA4 livre ses chiffres avec un jour de retard.`
              : null,
        periode: { du: cur.from, au: cur.to, jours, joursAvecDonnees: parJour.length },
        periodePrecedente: { du: prev.from, au: prev.to, joursAvecDonnees: precedentParJour.length },
        sessionsOrganiques: sessions,
        sessionsPeriodePrecedente: aPrecedent ? sessionsPrec : null,
        variationSessionsPct: aPrecedent ? variationPct(sessions, sessionsPrec) : null,
        moyenneParJour: arrondi(sessions / jours, 1),
        meilleurJour: meilleur,
        conversions: arrondi(conversions, 1),
        conversionsPeriodePrecedente: aPrecedent ? arrondi(conversionsPrec, 1) : null,
        visitesParJour: parJour.map((j) => [j.date, j._sum.sessions ?? 0] as [string, number]),
        pagesArrivee: {
          affiches: Math.min(limite, pages.length),
          tronque: pages.length > limite,
          total: null as number | null,
          elements: pages.slice(0, limite).map((p) => ({ page: extrait(p.landingPage, 200), sessions: p._sum.sessions ?? 0, partPct: sessions > 0 ? arrondi(((p._sum.sessions ?? 0) / sessions) * 100, 1) : null, conversions: arrondi(p._sum.conversions ?? 0, 1) })),
        },
      };
    }

    // ── Search Console résumée : MÊME période et même portée que l'écran du site et que lire_search_console ──
    const gsc = await preparerGsc(prisma, id, ctx.maintenant(), jours);
    let searchConsole: Record<string, unknown>;
    if (gsc.periode.dernierJour === null) {
      searchConsole = { disponible: false, note: "Aucune donnée Search Console stockée pour ce site." };
    } else {
      const [t, p] = await Promise.all([
        totauxContexte(prisma, id, gsc, gsc.periode.courante),
        gsc.periode.precedente ? totauxContexte(prisma, id, gsc, gsc.periode.precedente) : Promise.resolve(null),
      ]);
      // Période précédente sans aucun jour stocké : pas de comparaison (null), comme l'écran.
      const comparable = p !== null && p.jours > 0;
      searchConsole = {
        disponible: true,
        ...blocPeriode(gsc),
        clics: t.clics,
        impressions: t.impressions,
        ctrPct: t.ctrPct,
        position: t.position,
        clicsPeriodePrecedente: comparable ? p.clics : null,
        impressionsPeriodePrecedente: comparable ? p.impressions : null,
        variationClicsPct: comparable ? variationPct(t.clics, p.clics) : null,
        variationImpressionsPct: comparable ? variationPct(t.impressions, p.impressions) : null,
      };
    }

    const ga4Sessions = ga4.disponible === true ? (ga4.sessionsOrganiques as number) : null;
    const gscClics = searchConsole.disponible === true ? (searchConsole.clics as number) : null;
    const periode = {
      du: cur.from,
      au: cur.to,
      jours,
      precedente: { du: prev.from, au: prev.to },
      sourceFin: pt.sourceFin,
      collecteArretee: pt.arretee,
      dernierJourSearchConsole: pt.dernierJourGsc,
      dernierJourGa4: dernierGa4,
      note: noteGlobale,
    };
    return reussite(
      { site: siteCourt, periode, ga4, searchConsole },
      `Trafic ${jours} j : ${ga4Sessions === null ? "GA4 indisponible" : `${ga4Sessions} session(s) organique(s) GA4`}, ${gscClics === null ? "Search Console indisponible" : `${gscClics} clic(s) Search Console`}`,
    );
  },
});

// ── lire_visites_sites_suivis ─────────────────────────────────

const PERIODES = ["mois_en_cours", "mois_precedent", "jours"] as const;
const SITES_MAX = 30;
const SITES_DEFAUT = 15;

const NOTE_UMAMI =
  "Les visites Umami (page « Sites ») ne sont lues qu'en direct auprès d'Umami et ne sont PAS stockées : elles ne sont pas couvertes ici. " +
  "Ce résultat ne donne que les données stockées : sessions organiques GA4, clics Search Console, visites venues d'assistants IA et passages de robots.";

const schemaVisites = z.object({
  siteId: schemaSiteIdFacultatif,
  periode: z.enum(PERIODES).nullable().describe("mois_en_cours (du 1er du mois à aujourd'hui), mois_precedent, ou jours (les `jours` derniers jours) ; null = mois_en_cours."),
  jours: schemaJours(90, 30).describe("Nombre de jours quand periode = jours (1 à 90) ; null = 30. Ignoré sinon."),
  limite: schemaLimite(SITES_MAX, SITES_DEFAUT).describe(`Nombre maximal de sites détaillés (1 à ${SITES_MAX}) ; null = ${SITES_DEFAUT}.`),
});

/** Bornes AAAA-MM-JJ d'une période de visites. */
function bornesVisites(maintenant: Date, periode: (typeof PERIODES)[number], jours: number): { du: string; au: string; libelle: string } {
  const aujourdhui = jourIso(maintenant);
  if (periode === "jours") return { du: jourIso(new Date(maintenant.getTime() - (jours - 1) * 86_400_000)), au: aujourdhui, libelle: `${jours} derniers jours` };
  const debutMois = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), 1));
  if (periode === "mois_en_cours") return { du: jourIso(debutMois), au: aujourdhui, libelle: "mois en cours" };
  const debutPrecedent = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() - 1, 1));
  return { du: jourIso(debutPrecedent), au: jourIso(new Date(debutMois.getTime() - 86_400_000)), libelle: "mois précédent" };
}

export const lireVisitesSitesSuivis = definirOutil({
  nom: "lire_visites_sites_suivis",
  groupe: "trafic-audit",
  libelle: "Visites des sites suivis",
  description:
    "Visites des sites suivis, à partir de ce qui est STOCKÉ en base (aucun appel réseau) : par site, sessions organiques GA4, clics Search Console, visites venues d'assistants IA (ChatGPT, Perplexity…) et passages de robots, " +
    "sur le mois en cours (défaut), le mois précédent ou N jours. Utile pour « combien de visites ce mois-ci ? » : répondez avec ces chiffres en précisant leur source. " +
    "LIMITE : les visites Umami de la page « Sites » ne sont lues qu'en direct et ne sont pas stockées, donc non couvertes (`umami` le rappelle) ; ne les inventez pas. " +
    "Sans siteId, liste les sites visibles (le site de la conversation seul si elle est rattachée à un site), les plus visités d'abord. Pour le détail d'un site, enchaînez avec lire_trafic_site.",
  genre: "LECTURE",
  schema: schemaVisites,
  resumer: (e) => `Visites ${e.siteId ? `du site ${e.siteId}` : "des sites suivis"} (${e.periode ?? "mois_en_cours"})`,
  executer: async (e, ctx) => {
    const periode = e.periode ?? "mois_en_cours";
    const limite = valeurBornee(e.limite, SITES_DEFAUT, SITES_MAX);
    const bornes = bornesVisites(ctx.maintenant(), periode, valeurBornee(e.jours, 30, 90));
    const prisma = ctx.prisma;

    const visé = siteDePortee(ctx, e.siteId);
    let sites: Map<string, { id: string; nom: string; domaine: string }>;
    if (visé) {
      const r = await resoudreSite(ctx, visé);
      if (!r.ok) return r.echec;
      sites = new Map([[r.site.id, { id: r.site.id, nom: r.site.nom, domaine: r.site.domaine }]]);
    } else {
      sites = await indexSites(ctx);
    }
    const ids = [...sites.keys()];
    const date = { gte: bornes.du, lte: bornes.au };
    const [ga4, gsc, ia, robots] = ids.length === 0 ? [[], [], [], []] : await Promise.all([
      prisma.ga4DailyPage.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, date }, _sum: { sessions: true } }),
      prisma.gscDay.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, device: "ALL", date }, _sum: { clicks: true } }),
      prisma.seoAiReferralDay.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, day: date }, _sum: { visits: true } }),
      prisma.seoBotVisitDay.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, day: date }, _sum: { hits: true } }),
    ]);
    const parSite = new Map<string, { sessionsOrganiquesGa4: number | null; clicsSearchConsole: number | null; visitesAssistantsIa: number | null; passagesRobots: number | null }>();
    const ligne = (id: string) => {
      const l = parSite.get(id) ?? { sessionsOrganiquesGa4: null, clicsSearchConsole: null, visitesAssistantsIa: null, passagesRobots: null };
      parSite.set(id, l);
      return l;
    };
    for (const g of ga4) ligne(g.siteId).sessionsOrganiquesGa4 = g._sum.sessions ?? 0;
    for (const g of gsc) ligne(g.siteId).clicsSearchConsole = g._sum.clicks ?? 0;
    for (const g of ia) ligne(g.siteId).visitesAssistantsIa = g._sum.visits ?? 0;
    for (const g of robots) ligne(g.siteId).passagesRobots = g._sum.hits ?? 0;

    if (parSite.size === 0) {
      return echec(
        "INDISPONIBLE",
        "Aucune visite stockée sur cette période (GA4, Search Console, assistants IA, robots). Les visites Umami de la page « Sites » ne sont lues qu'en direct et ne sont pas couvertes par cet outil.",
      );
    }
    const lignes = [...parSite.entries()]
      .map(([id, l]) => ({ siteId: id, nom: extrait(sites.get(id)?.nom, 60), domaine: extrait(sites.get(id)?.domaine, 60), ...l }))
      .sort((a, b) => (b.sessionsOrganiquesGa4 ?? b.clicsSearchConsole ?? 0) - (a.sessionsOrganiquesGa4 ?? a.clicsSearchConsole ?? 0) || (a.nom ?? "").localeCompare(b.nom ?? ""));
    const somme = (cle: "sessionsOrganiquesGa4" | "clicsSearchConsole" | "visitesAssistantsIa" | "passagesRobots") => {
      const valeurs = lignes.map((l) => l[cle]).filter((v): v is number => v !== null);
      return valeurs.length > 0 ? valeurs.reduce((n, v) => n + v, 0) : null;
    };
    const totaux = { sessionsOrganiquesGa4: somme("sessionsOrganiquesGa4"), clicsSearchConsole: somme("clicsSearchConsole"), visitesAssistantsIa: somme("visitesAssistantsIa"), passagesRobots: somme("passagesRobots") };
    return reussite(
      {
        periode: { du: bornes.du, au: bornes.au, libelle: bornes.libelle },
        totaux,
        sites: listeBornee(lignes.slice(0, limite), sites.size),
        sitesSansDonnees: Math.max(0, sites.size - parSite.size),
        umami: NOTE_UMAMI,
        note: "null = aucune donnée stockée pour cette source sur la période (différent de 0).",
      },
      `${bornes.libelle} : ${parSite.size} site(s) avec données stockées (visites Umami en direct non couvertes)`,
    );
  },
});
