/**
 * Outils de lecture de l'AUDIT TECHNIQUE d'un site : `lire_audit_technique`, `lire_vitesse_pagespeed`,
 * `lire_donnees_structurees`, `lire_indexation`.
 *
 * LECTURE SEULE : requêtes Prisma bornées par `ctx.prisma` (comptages et regroupements en base, jamais de lecture complète
 * d'`AuditPage` / `AuditIssue`), aucune exploration, aucun appel PageSpeed ni Google. Les libellés des contrôles viennent du
 * catalogue statique `checks-catalog.ts` (pur). Les réglages d'audit (`SiteAuditSettings`, dont les identifiants HTTP) ne sont
 * JAMAIS lus. Les URL de pages et les titres (texte tiers) sont réduits à un chemin ou à un extrait court.
 */
import { z } from "zod";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { definirOutil, echec, reussite, type ContexteOutil, type ResultatExecution } from "../contrat";

/** Données d'un résultat : objet JSON compact (les formes varient selon la vue demandée). */
type Donnees = Record<string, unknown>;
import { arrondi, extrait, iso, jourIso, listeBornee, periodeJours, resoudreSite, schemaJours, schemaLimite, schemaSiteIdFacultatif, valeurBornee, variationPct } from "./communs";

type Prisma = ContexteOutil["prisma"];

/** Chemin (avec paramètres) d'une URL, coupé : le domaine est celui du site. */
export function cheminCourt(url: string | null | undefined, max = 100): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return extrait(`${u.pathname}${u.search}`, max);
  } catch {
    return extrait(url, max);
  }
}

const RANG_GRAVITE: Record<string, number> = { ERROR: 0, WARNING: 1, NOTICE: 2, error: 0, warning: 1 };
const rangGravite = (g: string): number => RANG_GRAVITE[g] ?? 9;
const LIBELLE_GRAVITE: Record<string, string> = { ERROR: "erreur", WARNING: "avertissement", NOTICE: "remarque" };

const CHAMPS_AUDIT = {
  id: true,
  status: true,
  trigger: true,
  queuedAt: true,
  startedAt: true,
  finishedAt: true,
  pagesDiscovered: true,
  pagesCrawled: true,
  errorCount: true,
  warningCount: true,
  noticeCount: true,
  healthScore: true,
  optimizationScore: true,
  error: true,
  detailsPurgedAt: true,
} as const;

/**
 * Audit visé : celui de l'id demandé (qui doit appartenir au site), sinon, comme l'écran Audit (score-issues.ts, resolveAudit),
 * le dernier audit SUCCESS dont le détail n'est PAS purgé, trié par `startedAt` (départage par date de mise en file puis id :
 * les audits sans `startedAt` ne se départagent que par là). À défaut (tous purgés), le dernier audit SUCCESS même purgé (il
 * n'a plus que le score et les compteurs), sinon le dernier audit quel que soit son état. `null` si aucun.
 */
export async function choisirAudit(prisma: Prisma, siteId: string, auditId: string | null) {
  if (auditId) return prisma.siteAudit.findFirst({ where: { id: auditId, siteId }, select: CHAMPS_AUDIT });
  const lisible = await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS", detailsPurgedAt: null }, orderBy: [{ startedAt: "desc" }, { queuedAt: "desc" }, { id: "desc" }], select: CHAMPS_AUDIT });
  if (lisible) return lisible;
  const reussi = await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS" }, orderBy: [{ startedAt: "desc" }, { queuedAt: "desc" }, { id: "desc" }], select: CHAMPS_AUDIT });
  if (reussi) return reussi;
  return prisma.siteAudit.findFirst({ where: { siteId }, orderBy: [{ queuedAt: "desc" }, { id: "desc" }], select: CHAMPS_AUDIT });
}

/** Audit terminé plus récent que `audit` mais dont le détail est purgé (l'écran l'ignore) ; nul s'il n'y en a pas. */
async function auditPurgePlusRecent(prisma: Prisma, siteId: string, audit: { startedAt: Date | null; detailsPurgedAt: Date | null }) {
  if (audit.detailsPurgedAt || !audit.startedAt) return null;
  return prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: { not: null }, startedAt: { gt: audit.startedAt } },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, startedAt: true, healthScore: true, errorCount: true },
  });
}

/** Contrôles informatifs (écartés des compteurs et listes par l'écran Audit : ils ne sont pas des problèmes). */
const estInformatif = (checkId: string): boolean => getCheck(checkId)?.informational === true;

const schemaAuditId = z.string().min(1).max(64).nullable().describe("Identifiant d'un audit précis (celui d'un audit de l'historique renvoyé par cet outil) ; null = dernier audit terminé du site.");

// ── lire_audit_technique ──────────────────────────────────────

const PAGES_DEFAUT = 8;
const PAGES_MAX = 15;
const TYPES_MAX = 15;
const NOUVEAUX_MAX = 10;

export const lireAuditTechnique = definirOutil({
  nom: "lire_audit_technique",
  groupe: "trafic-audit",
  libelle: "Audit technique d'un site",
  description:
    "Résultat de l'audit technique d'UN site (exploration des pages) : score de santé et d'optimisation (0-100), statut, date, nombre de pages " +
    "explorées, compteurs d'erreurs / avertissements / remarques, problèmes regroupés par contrôle (libellé, gravité, nombre d'occurrences, " +
    "site entier ou page), pages les plus touchées par des erreurs (chemin court, code HTTP, contrôles en cause) et historique des 5 derniers " +
    "audits. À utiliser pour « quel est le score d'audit d'ImmoTopia et ses problèmes graves ? ». `siteId` : id du site (lister_sites) ; null = site " +
    "de la conversation. `auditId` : null = dernier audit réussi (sinon id pris dans l'historique). `limitePages` : pages les plus touchées " +
    `(1 à ${PAGES_MAX}) ; null = ${PAGES_DEFAUT}. Pour la vitesse, les données structurées ou l'indexation, utilisez lire_vitesse_pagespeed, ` +
    "lire_donnees_structurees, lire_indexation. Un audit ancien purgé n'a plus que le score et les compteurs. Rien n'est relancé.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    auditId: schemaAuditId,
    limitePages: schemaLimite(PAGES_MAX, PAGES_DEFAUT),
  }),
  resumer: (e) => `Audit technique du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const limitePages = valeurBornee(e.limitePages, PAGES_DEFAUT, PAGES_MAX);
    const audit = await choisirAudit(ctx.prisma, site.id, e.auditId);
    if (!audit) {
      if (e.auditId) return echec("INTROUVABLE", "Cet audit n'existe pas pour ce site : relancez lire_audit_technique avec auditId à null pour voir l'historique.");
      return reussite({ site, audit: null, historique: [], note: "Aucun audit n'a encore été réalisé pour ce site." }, "Aucun audit pour ce site");
    }

    const [historique, groupes, pagesGraves] = await Promise.all([
      ctx.prisma.siteAudit.findMany({
        where: { siteId: site.id },
        orderBy: [{ queuedAt: "desc" }, { id: "desc" }],
        take: 5,
        select: { id: true, status: true, queuedAt: true, healthScore: true, errorCount: true, pagesCrawled: true },
      }),
      ctx.prisma.auditIssue.groupBy({ by: ["checkId", "severity"], where: { auditId: audit.id }, _count: { _all: true } }),
      ctx.prisma.auditIssue.groupBy({
        by: ["pageId"],
        where: { auditId: audit.id, severity: "ERROR", pageId: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { id: "desc" } },
        take: limitePages,
      }),
    ]);

    // Audit précédent terminé : évolution du score.
    const precedent = await ctx.prisma.siteAudit.findFirst({
      where: { siteId: site.id, status: "SUCCESS", queuedAt: { lt: audit.queuedAt }, id: { not: audit.id } },
      orderBy: [{ queuedAt: "desc" }, { id: "desc" }],
      select: { id: true, queuedAt: true, healthScore: true, errorCount: true, warningCount: true, noticeCount: true, detailsPurgedAt: true },
    });
    const purgePlusRecent = e.auditId ? null : await auditPurgePlusRecent(ctx.prisma, site.id, audit);
    // Occurrences par contrôle de l'audit précédent (détail encore conservé), pour la variation ; nul sinon.
    const groupesAvant = precedent && !precedent.detailsPurgedAt && !audit.detailsPurgedAt ? await ctx.prisma.auditIssue.groupBy({ by: ["checkId"], where: { auditId: precedent.id }, _count: { _all: true } }) : null;
    const occurrencesAvant = groupesAvant ? new Map(groupesAvant.map((g) => [g.checkId, g._count._all])) : null;

    const occurrencesParControle = new Map<string, number>();
    for (const g of groupes) if (!estInformatif(g.checkId)) occurrencesParControle.set(g.checkId, (occurrencesParControle.get(g.checkId) ?? 0) + g._count._all);
    const parType = groupes
      .filter((g) => !estInformatif(g.checkId))
      .map((g) => {
        const def = getCheck(g.checkId);
        return {
          controle: extrait(g.checkId, 80),
          libelle: extrait(def?.label ?? g.checkId, 100),
          rapport: def?.report ?? null,
          gravite: LIBELLE_GRAVITE[g.severity] ?? g.severity,
          portee: def?.scope ?? null,
          occurrences: g._count._all,
          variation: occurrencesAvant ? g._count._all - (occurrencesAvant.get(g.checkId) ?? 0) : null,
          _rang: rangGravite(g.severity),
        };
      })
      .sort((a, b) => a._rang - b._rang || b.occurrences - a.occurrences || (a.controle ?? "").localeCompare(b.controle ?? ""));
    const typesAffiches = parType.slice(0, TYPES_MAX).map(({ _rang, ...reste }) => {
      void _rang;
      return reste;
    });

    // Contrôles absents de l'audit précédent (nouveaux problèmes), les plus fréquents d'abord.
    const nouveaux = occurrencesAvant
      ? [...occurrencesParControle.entries()]
          .filter(([id]) => !occurrencesAvant.has(id))
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([id, n]) => ({ controle: extrait(id, 80), libelle: extrait(getCheck(id)?.label ?? id, 100), occurrences: n }))
      : null;

    const idsPages = pagesGraves.flatMap((g) => (g.pageId === null ? [] : [g.pageId]));
    const [pages, problemesPages] =
      idsPages.length === 0
        ? [[], []]
        : await Promise.all([
            ctx.prisma.auditPage.findMany({ where: { id: { in: idsPages }, auditId: audit.id }, select: { id: true, url: true, statusCode: true, title: true } }),
            ctx.prisma.auditIssue.findMany({ where: { auditId: audit.id, pageId: { in: idsPages }, severity: "ERROR" }, select: { pageId: true, checkId: true }, take: 400 }),
          ]);
    const pageParId = new Map(pages.map((p) => [p.id, p]));
    const controlesParPage = new Map<number, string[]>();
    for (const p of problemesPages) {
      if (p.pageId === null) continue;
      const liste = controlesParPage.get(p.pageId) ?? [];
      const libelle = getCheck(p.checkId)?.label ?? p.checkId;
      if (!liste.includes(libelle) && liste.length < 4) liste.push(libelle);
      controlesParPage.set(p.pageId, liste);
    }
    const pagesTouchees = pagesGraves.flatMap((g) => {
      const page = g.pageId === null ? undefined : pageParId.get(g.pageId);
      if (!page || g.pageId === null) return [];
      return [{ page: cheminCourt(page.url), titre: extrait(page.title, 80), codeHttp: page.statusCode, erreurs: g._count._all, controles: controlesParPage.get(g.pageId) ?? [] }];
    });

    const scoreAvant = precedent?.healthScore ?? null;
    const donnees = {
      site: { id: site.id, nom: site.nom, domaine: site.domaine },
      audit: {
        id: audit.id,
        statut: audit.status,
        declencheur: audit.trigger,
        misEnFileLe: iso(audit.queuedAt),
        termineLe: iso(audit.finishedAt),
        pagesDecouvertes: audit.pagesDiscovered,
        pagesExplorees: audit.pagesCrawled,
        scoreSante: arrondi(audit.healthScore, 1),
        scoreOptimisation: arrondi(audit.optimizationScore, 1),
        erreurs: audit.errorCount,
        avertissements: audit.warningCount,
        remarques: audit.noticeCount,
        detailsPurges: audit.detailsPurgedAt !== null,
        motifEchec: extrait(audit.error, 200),
      },
      evolution: precedent
        ? { auditPrecedentId: precedent.id, auditPrecedentLe: iso(precedent.queuedAt), scorePrecedent: arrondi(scoreAvant, 1), deltaScoreSante: audit.healthScore !== null && scoreAvant !== null ? arrondi(audit.healthScore - scoreAvant, 1) : null, variationPct: variationPct(audit.healthScore, scoreAvant), deltaErreurs: audit.errorCount - precedent.errorCount, deltaAvertissements: audit.warningCount - precedent.warningCount, deltaRemarques: audit.noticeCount - precedent.noticeCount, detailPrecedentDisponible: occurrencesAvant !== null }
        : null,
      nouveauxControles: nouveaux ? { total: nouveaux.length, affiches: Math.min(nouveaux.length, NOUVEAUX_MAX), tronque: nouveaux.length > NOUVEAUX_MAX, elements: nouveaux.slice(0, NOUVEAUX_MAX) } : null,
      auditPlusRecentPurge: purgePlusRecent ? { id: purgePlusRecent.id, demarreLe: iso(purgePlusRecent.startedAt), scoreSante: arrondi(purgePlusRecent.healthScore, 1), erreurs: purgePlusRecent.errorCount } : null,
      problemesParControle: { total: parType.length, affiches: typesAffiches.length, tronque: parType.length > typesAffiches.length, elements: typesAffiches },
      pagesLesPlusTouchees: pagesTouchees,
      historique: historique.map((h) => ({ auditId: h.id, statut: h.status, le: iso(h.queuedAt), scoreSante: arrondi(h.healthScore, 1), erreurs: h.errorCount, pagesExplorees: h.pagesCrawled })),
      note: purgePlusRecent
        ? "Un audit plus récent existe mais son détail est purgé (l'écran Audit l'ignore) : les problèmes ci-dessus viennent du dernier audit dont le détail est conservé ; auditPlusRecentPurge donne son score et ses erreurs."
        : audit.detailsPurgedAt ? "Audit ancien : le détail des problèmes a été purgé, seuls le score et les compteurs restent." : audit.status !== "SUCCESS" ? "Cet audit n'est pas terminé avec succès : les chiffres peuvent être partiels." : null,
    };
    return reussite(
      donnees,
      `Audit ${audit.status === "SUCCESS" ? "terminé" : audit.status}${audit.healthScore !== null ? `, score de santé ${arrondi(audit.healthScore, 0)}/100` : ""}, ${audit.errorCount} erreur(s), ${audit.warningCount} avertissement(s)`,
    );
  },
});

// ── lire_vitesse_pagespeed ────────────────────────────────────

const JOURS_VITESSE_DEFAUT = 30;
const JOURS_VITESSE_MAX = 90;
const MESURES_LUES_MAX = 3000;
const PIRES_DEFAUT = 5;
const PIRES_MAX = 15;
const POINTS_SERIE_MAX = 10;
const APPAREILS_PS = ["mobile", "desktop"] as const;

interface Mesure {
  url: string;
  device: string;
  date: string;
  labScore: number | null;
  labLcpMs: number | null;
  labCls: number | null;
  labTbtMs: number | null;
  cruxLcpMs: number | null;
  cruxInpMs: number | null;
  cruxCls: number | null;
  error: string | null;
}

const moyenne = (valeurs: number[]): number | null => (valeurs.length === 0 ? null : arrondi(valeurs.reduce((s, v) => s + v, 0) / valeurs.length, 1));

/** Lecture Lighthouse : 90 et plus = bon, 50 à 89 = à améliorer, moins de 50 = mauvais. */
function niveauScore(score: number): "bon" | "ameliorer" | "mauvais" {
  return score >= 90 ? "bon" : score >= 50 ? "ameliorer" : "mauvais";
}

function syntheseAppareil(mesures: Mesure[], limitePires: number) {
  const valides = mesures.filter((m) => m.error === null && m.labScore !== null);
  const dates = [...new Set(valides.map((m) => m.date))].sort();
  // Dernière mesure de chaque page (les mesures arrivent déjà de la plus récente à la plus ancienne).
  const derniereParPage = new Map<string, Mesure>();
  for (const m of valides) if (!derniereParPage.has(m.url)) derniereParPage.set(m.url, m);
  const dernieres = [...derniereParPage.values()];
  const scores = dernieres.map((m) => m.labScore as number);
  const serie = dates.slice(-POINTS_SERIE_MAX).map((d) => ({ date: d, scoreMoyen: moyenne(valides.filter((m) => m.date === d).map((m) => m.labScore as number)), pages: valides.filter((m) => m.date === d).length }));
  const premier = serie[0]?.scoreMoyen ?? null;
  const dernier = serie[serie.length - 1]?.scoreMoyen ?? null;
  const delta = serie.length >= 2 && premier !== null && dernier !== null ? arrondi(dernier - premier, 1) : null;
  const repartition = { bon: 0, ameliorer: 0, mauvais: 0 };
  for (const s of scores) repartition[niveauScore(s)] += 1;
  return {
    mesures: mesures.length,
    mesuresEnErreur: mesures.filter((m) => m.error !== null).length,
    pagesMesurees: dernieres.length,
    derniereDate: dates[dates.length - 1] ?? null,
    scoreMoyen: moyenne(scores),
    scoreMoyenLcpMs: moyenne(dernieres.flatMap((m) => (m.labLcpMs === null ? [] : [m.labLcpMs]))),
    repartitionScores: repartition,
    tendance: {
      deltaScoreMoyen: delta,
      sens: delta === null ? null : Math.abs(delta) < 2 ? "stable" : delta > 0 ? "hausse" : "baisse",
      du: serie[0]?.date ?? null,
      au: serie[serie.length - 1]?.date ?? null,
    },
    serieScoreMoyen: serie,
    piresPages: [...dernieres]
      .sort((a, b) => (a.labScore as number) - (b.labScore as number) || a.url.localeCompare(b.url))
      .slice(0, limitePires)
      .map((m) => ({ page: cheminCourt(m.url), date: m.date, score: m.labScore, lcpMs: m.labLcpMs, cls: arrondi(m.labCls, 3), tbtMs: m.labTbtMs, lcpVisiteursMs: m.cruxLcpMs, inpVisiteursMs: m.cruxInpMs, clsVisiteurs: arrondi(m.cruxCls, 3) })),
  };
}

export const lireVitessePagespeed = definirOutil({
  nom: "lire_vitesse_pagespeed",
  groupe: "trafic-audit",
  libelle: "Vitesse des pages (PageSpeed)",
  description:
    "Vitesse des pages d'UN site d'après les mesures PageSpeed / Lighthouse déjà enregistrées : par appareil (mobile, ordinateur), score moyen 0-100, " +
    "répartition bon (90+) / à améliorer (50-89) / mauvais (<50), temps de chargement LCP en ms, tendance entre la plus ancienne et la dernière " +
    "mesure de la période, pires pages (chemin court, score, LCP, CLS, TBT, mesures des vrais visiteurs CrUX quand elles existent), et en synthèse la " +
    "vitesse réelle des visiteurs (Web Vitals : p75 moyen, part de mesures bonnes) quand elle est collectée. À utiliser pour « les pages sont-elles " +
    "rapides sur mobile ? ». `appareil` : mobile ou desktop, null = les deux. `jours` : période en jours (1 à " + JOURS_VITESSE_MAX + ") ; null = " + JOURS_VITESSE_DEFAUT + ". " +
    `\`limitePires\` : nombre de pires pages par appareil (1 à ${PIRES_MAX}) ; null = ${PIRES_DEFAUT}. Aucune mesure n'est lancée : si rien n'est enregistré, ` +
    "la réponse est vide.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    appareil: z.enum(APPAREILS_PS).nullable().describe("mobile ou desktop ; null = les deux appareils."),
    jours: schemaJours(JOURS_VITESSE_MAX, JOURS_VITESSE_DEFAUT),
    limitePires: schemaLimite(PIRES_MAX, PIRES_DEFAUT),
  }),
  resumer: (e) => `Vitesse des pages du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const jours = valeurBornee(e.jours, JOURS_VITESSE_DEFAUT, JOURS_VITESSE_MAX);
    const limitePires = valeurBornee(e.limitePires, PIRES_DEFAUT, PIRES_MAX);
    const p = periodeJours(ctx.maintenant(), jours);
    const appareils = e.appareil ? [e.appareil] : [...APPAREILS_PS];
    const device = e.appareil ? { device: e.appareil === "mobile" ? ("MOBILE" as const) : ("DESKTOP" as const) } : {};

    const [lignes, total, vitals] = await Promise.all([
      ctx.prisma.pageSpeedMeasure.findMany({
        where: { siteId: site.id, date: { gte: p.duJour, lte: p.auJour }, ...device },
        select: { url: true, device: true, date: true, labScore: true, labLcpMs: true, labCls: true, labTbtMs: true, cruxLcpMs: true, cruxInpMs: true, cruxCls: true, error: true },
        orderBy: [{ date: "desc" }, { url: "asc" }],
        take: MESURES_LUES_MAX,
      }),
      ctx.prisma.pageSpeedMeasure.count({ where: { siteId: site.id, date: { gte: p.duJour, lte: p.auJour }, ...device } }),
      ctx.prisma.seoWebVitalDay.groupBy({
        by: ["metric", "device"],
        where: { siteId: site.id, day: { gte: p.duJour, lte: p.auJour }, ...(e.appareil ? { device: e.appareil } : {}) },
        _sum: { samples: true, goodCount: true, needsImprovementCount: true, poorCount: true },
        _avg: { p75: true },
      }),
    ]);

    const parAppareil = appareils.map((a) => {
      const mesures: Mesure[] = lignes.filter((l) => l.device === (a === "mobile" ? "MOBILE" : "DESKTOP")).map((l) => ({ ...l, device: a }));
      return { appareil: a, ...syntheseAppareil(mesures, limitePires) };
    });
    const vitesseReelle = vitals
      .map((v) => {
        const echantillons = v._sum.samples ?? 0;
        const bonnes = v._sum.goodCount ?? 0;
        return { metrique: v.metric, appareil: v.device, p75Moyen: arrondi(v._avg.p75, v.metric === "CLS" ? 3 : 0), unite: v.metric === "CLS" ? "score" : "ms", echantillons, partBonnePct: echantillons > 0 ? arrondi((bonnes / echantillons) * 100, 1) : null, mauvaises: v._sum.poorCount ?? 0 };
      })
      .sort((a, b) => a.metrique.localeCompare(b.metrique) || a.appareil.localeCompare(b.appareil));

    const donnees = {
      site: { id: site.id, nom: site.nom, domaine: site.domaine },
      periode: { du: p.duJour, au: p.auJour, jours },
      mesuresEnregistrees: total,
      mesuresLues: lignes.length,
      parAppareil,
      vitesseReelleVisiteurs: vitesseReelle,
      note: total === 0 ? "Aucune mesure PageSpeed enregistrée sur la période : la collecte PageSpeed n'a pas tourné pour ce site." : lignes.length < total ? "Seules les mesures les plus récentes ont été lues (période très chargée)." : null,
    };
    const principal = parAppareil.find((a) => a.scoreMoyen !== null);
    return reussite(donnees, total === 0 ? "Aucune mesure PageSpeed sur la période" : `${total} mesure(s) PageSpeed${principal ? `, score moyen ${principal.scoreMoyen}/100 (${principal.appareil})` : ""}`);
  },
});

// ── lire_donnees_structurees ──────────────────────────────────

const EXEMPLES_DEFAUT = 8;
const EXEMPLES_MAX = 15;

export const lireDonneesStructurees = definirOutil({
  nom: "lire_donnees_structurees",
  groupe: "trafic-audit",
  libelle: "Données structurées d'un site",
  description:
    "Problèmes de DONNÉES STRUCTURÉES (schema.org : JSON-LD, microdata, RDFa) détectés par le dernier audit d'UN site : total par gravité (erreur, " +
    "avertissement), par type schema.org (Product, FAQPage, « general »…), règles les plus fréquentes (code, propriété) et quelques exemples avec la " +
    "page concernée (chemin court) et le message. À utiliser pour « les données structurées sont-elles correctes ? ». `siteId` : id du site " +
    "(lister_sites) ; null = site de la conversation. `auditId` : null = dernier audit réussi. `gravite` : error, warning ou null = les deux. " +
    `\`limite\` : nombre d'exemples (1 à ${EXEMPLES_MAX}) ; null = ${EXEMPLES_DEFAUT}. Les données viennent de l'audit déjà fait : rien n'est ré-exploré.`,
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    auditId: schemaAuditId,
    gravite: z.enum(["error", "warning"]).nullable().describe("error ou warning pour ne lister que cette gravité dans les exemples ; null = les deux."),
    limite: schemaLimite(EXEMPLES_MAX, EXEMPLES_DEFAUT),
  }),
  resumer: (e) => `Données structurées du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const limite = valeurBornee(e.limite, EXEMPLES_DEFAUT, EXEMPLES_MAX);
    const audit = await choisirAudit(ctx.prisma, site.id, e.auditId);
    if (!audit) {
      if (e.auditId) return echec("INTROUVABLE", "Cet audit n'existe pas pour ce site : relancez lire_audit_technique avec auditId à null pour voir l'historique.");
      return reussite({ site, audit: null, total: 0, note: "Aucun audit n'a encore été réalisé pour ce site." }, "Aucun audit pour ce site");
    }
    const filtreGravite = e.gravite ? { severity: e.gravite } : {};
    const [parGravite, parType, parRegle, exemples, totalExemples] = await Promise.all([
      ctx.prisma.auditStructuredIssue.groupBy({ by: ["severity"], where: { auditId: audit.id }, _count: { _all: true } }),
      ctx.prisma.auditStructuredIssue.groupBy({ by: ["type", "severity"], where: { auditId: audit.id }, _count: { _all: true } }),
      ctx.prisma.auditStructuredIssue.groupBy({ by: ["code", "type", "property", "severity"], where: { auditId: audit.id }, _count: { _all: true }, orderBy: { _count: { id: "desc" } }, take: 12 }),
      ctx.prisma.auditStructuredIssue.findMany({
        where: { auditId: audit.id, ...filtreGravite },
        orderBy: [{ severity: "asc" }, { id: "asc" }],
        take: limite,
        select: { type: true, property: true, severity: true, code: true, message: true, page: { select: { url: true } } },
      }),
      ctx.prisma.auditStructuredIssue.count({ where: { auditId: audit.id, ...filtreGravite } }),
    ]);
    const nombre = (g: string) => parGravite.find((x) => x.severity === g)?._count._all ?? 0;
    const types = new Map<string, { type: string; erreurs: number; avertissements: number }>();
    for (const g of parType) {
      const l = types.get(g.type) ?? { type: g.type, erreurs: 0, avertissements: 0 };
      if (g.severity === "error") l.erreurs += g._count._all;
      else l.avertissements += g._count._all;
      types.set(g.type, l);
    }
    const typesTries = [...types.values()].sort((a, b) => b.erreurs - a.erreurs || b.avertissements - a.avertissements || a.type.localeCompare(b.type));
    const total = nombre("error") + nombre("warning");
    const donnees = {
      site: { id: site.id, nom: site.nom, domaine: site.domaine },
      audit: { id: audit.id, statut: audit.status, le: iso(audit.queuedAt), pagesExplorees: audit.pagesCrawled },
      total,
      erreurs: nombre("error"),
      avertissements: nombre("warning"),
      parType: listeBornee(typesTries.slice(0, TYPES_MAX), typesTries.length),
      reglesLesPlusFrequentes: parRegle.map((g) => ({ code: g.code || null, type: g.type, propriete: g.property, gravite: g.severity, occurrences: g._count._all })),
      exemples: listeBornee(
        exemples.map((x) => ({ type: x.type, propriete: x.property, gravite: x.severity, code: x.code || null, page: cheminCourt(x.page.url), message: extrait(x.message, 200) })),
        totalExemples,
      ),
      note: audit.detailsPurgedAt ? "Audit ancien purgé : le détail n'est plus disponible." : null,
    };
    return reussite(donnees, total === 0 ? "Aucun problème de données structurées dans l'audit" : `${total} problème(s) de données structurées : ${nombre("error")} erreur(s), ${nombre("warning")} avertissement(s)`);
  },
});

// ── lire_indexation ───────────────────────────────────────────

const SONDES_DEFAUT = 10;
const SONDES_MAX = 30;

export const lireIndexation = definirOutil({
  nom: "lire_indexation",
  groupe: "trafic-audit",
  libelle: "Indexation et sondes de pages",
  description:
    "Surveillance de la disponibilité et de l'indexation des pages importantes d'UN site, d'après ce qui est enregistré : sondes de disponibilité " +
    "(pages sondées, répondant correctement ou en erreur, échecs consécutifs, dernier code HTTP), pages surveillées pour détecter un changement de " +
    "contenu (dernier changement, contrôles en erreur), et dernières soumissions IndexNow (nombre d'URL envoyées, réponse, succès). À utiliser pour " +
    "« les pages importantes répondent-elles ? », « a-t-on prévenu les moteurs de nos nouvelles pages ? ». `siteId` : id du site (lister_sites) ; null = site " +
    `de la conversation. \`limite\` : nombre de pages et de soumissions listées (1 à ${SONDES_MAX}) ; null = ${SONDES_DEFAUT}. Ne contient PAS le verdict ` +
    "d'indexation Google page par page (inspection d'URL) : voir les alertes d'indexation du site. Aucune sonde n'est lancée.",
  genre: "LECTURE",
  schema: z.object({ siteId: schemaSiteIdFacultatif, limite: schemaLimite(SONDES_MAX, SONDES_DEFAUT) }),
  resumer: (e) => `Indexation et sondes du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const limite = valeurBornee(e.limite, SONDES_DEFAUT, SONDES_MAX);
    const maintenant = ctx.maintenant();
    const il7 = jourIso(new Date(maintenant.getTime() - 6 * 86_400_000));
    const [sondesTotal, sondesEnEchec, sondes, surveillees, surveilleesEnErreur, surveilleesChangees, changements, soumissionsTotal, soumissions, quotaJours] = await Promise.all([
      ctx.prisma.seoPageProbe.count({ where: { siteId: site.id } }),
      ctx.prisma.seoPageProbe.count({ where: { siteId: site.id, OR: [{ failures: { gt: 0 } }, { lastStatus: null }, { lastStatus: { gte: 400 } }] } }),
      ctx.prisma.seoPageProbe.findMany({
        where: { siteId: site.id },
        orderBy: [{ failures: "desc" }, { url: "asc" }],
        take: limite,
        select: { url: true, lastStatus: true, failures: true, lastCheckedAt: true, lastError: true },
      }),
      ctx.prisma.seoPageWatch.count({ where: { siteId: site.id } }),
      ctx.prisma.seoPageWatch.count({ where: { siteId: site.id, consecutiveErrors: { gt: 0 } } }),
      ctx.prisma.seoPageWatch.count({ where: { siteId: site.id, lastChangedAt: { not: null } } }),
      ctx.prisma.seoPageWatch.findMany({
        where: { siteId: site.id, lastChangedAt: { not: null } },
        orderBy: [{ lastChangedAt: "desc" }, { id: "asc" }],
        take: limite,
        select: { url: true, importance: true, lastChangedAt: true, lastCheckedAt: true, lastStatus: true, consecutiveErrors: true },
      }),
      ctx.prisma.seoIndexNowSubmission.count({ where: { siteId: site.id } }),
      ctx.prisma.seoIndexNowSubmission.findMany({
        where: { siteId: site.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: Math.min(limite, 10),
        select: { urlCount: true, httpStatus: true, ok: true, error: true, createdAt: true },
      }),
      ctx.prisma.seoPageProbeDay.findMany({ where: { siteId: site.id, day: { gte: il7 } }, orderBy: { day: "desc" }, take: 7, select: { day: true, claimed: true } }),
    ]);
    const donnees = {
      site: { id: site.id, nom: site.nom, domaine: site.domaine },
      sondes: {
        total: sondesTotal,
        enEchec: sondesEnEchec,
        enBonEtat: Math.max(0, sondesTotal - sondesEnEchec),
        pages: listeBornee(
          sondes.map((s) => ({ page: cheminCourt(s.url), dernierCodeHttp: s.lastStatus, echecsConsecutifs: s.failures, controleLe: iso(s.lastCheckedAt), motif: extrait(s.lastError, 120) })),
          sondesTotal,
        ),
        controlesParJourSurSeptJours: quotaJours.map((q) => ({ jour: q.day, controles: q.claimed })),
      },
      pagesSurveillees: {
        total: surveillees,
        enErreur: surveilleesEnErreur,
        avecChangementDetecte: surveilleesChangees,
        derniersChangements: listeBornee(
          changements.map((c) => ({ page: cheminCourt(c.url), importance: c.importance, changeLe: iso(c.lastChangedAt), controleLe: iso(c.lastCheckedAt), dernierCodeHttp: c.lastStatus, erreursConsecutives: c.consecutiveErrors })),
          surveilleesChangees,
        ),
      },
      soumissionsIndexNow: listeBornee(
        soumissions.map((s) => ({ le: iso(s.createdAt), urlsEnvoyees: s.urlCount, codeHttp: s.httpStatus, reussie: s.ok, motif: extrait(s.error, 150) })),
        soumissionsTotal,
      ),
    };
    return reussite(
      donnees,
      `${sondesTotal} page(s) sondée(s) dont ${sondesEnEchec} en échec, ${surveillees} page(s) surveillée(s), ${soumissionsTotal} soumission(s) IndexNow`,
    );
  },
});
