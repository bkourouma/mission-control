/**
 * Outils de LECTURE de la rédaction SEO : documents (avec leur dernier score d'originalité), stratégies de contenu, plan éditorial,
 * et originalité des pages publiées.
 *
 * Tout est lu par `ctx.prisma` : les services de `src/lib/seo/writing/` et `src/lib/seo/originality/` utilisent le client Prisma
 * global (et certains écrivent). Seuls des modules PURS sont importés (types, libellés, comptage de mots). Aucun texte entier n'est
 * renvoyé : des extraits courts (300 caractères pour une version de document, 200 pour le reste). Les rapports d'originalité
 * détaillés (`SeoOriginalityRun.report`, doublons des pages) ne sont pas lus : seulement le score, le niveau et un compte.
 */
import { z } from "zod";
import { definirOutil, echec, reussite, type ResultatExecution } from "../contrat";
import {
  WRITING_DOC_STATUSES,
  WRITING_DOC_STATUS_LABELS,
  WRITING_DOC_TYPES,
  WRITING_DOC_TYPE_LABELS,
  WRITING_VERSION_KIND_LABELS,
  countWordsInHtml,
  htmlToText,
} from "@/lib/seo/writing/types";
import { CONTENT_STRATEGY_STATUS_LABELS, isContentStrategyStatus } from "@/lib/seo/keywords-research/types";
import { arrondi, extrait, filtreSite, indexSites, iso, lireJson, listeBornee, resoudreSite, schemaLimite, schemaSiteIdFacultatif, siteDePortee, valeurBornee } from "./communs";

/** Données renvoyées : un objet compact dont la forme dépend de la demande. */
type Donnees = Record<string, unknown>;

const NIVEAUX = ["good", "watch", "low"] as const;
const LIBELLE_NIVEAU: Record<string, string> = { good: "Original", watch: "À surveiller", low: "Peu original" };
/** Versions d'un document renvoyées au plus. */
const VERSIONS_MAX = 15;
/** Passages d'originalité d'un document renvoyés au plus. */
const PASSAGES_MAX = 5;

const libelleNiveau = (niveau: string | null | undefined): string | null => (niveau ? (LIBELLE_NIVEAU[niveau] ?? niveau) : null);

// ── 1. lire_documents_redaction ───────────────────────────────

export const lireDocumentsRedaction = definirOutil({
  nom: "lire_documents_redaction",
  groupe: "redaction-contenu",
  libelle: "Lecture des documents de rédaction",
  description:
    "Documents de rédaction SEO (articles et pages optimisées) : titre, type, statut (en génération, brouillon, en relecture, validé), mot-clé cible, nombre de mots, " +
    "score d'originalité du DERNIER passage (0-100 ; niveau Original / À surveiller / Peu original) et si le score est périmé, dates, état de l'envoi vers WordPress. " +
    "À utiliser pour « quels articles sont en cours de rédaction et sont-ils assez originaux ? ». Filtres : statut, type. " +
    "Avec `documentId` (pris dans la liste) : détail d'un document, avec ses versions (type, libellé, taille, extrait de 300 caractères au plus, jamais le texte entier) " +
    "et l'historique de ses passages d'originalité. Sans `documentId` et pour un site : la liste est complétée d'une synthèse des stratégies de contenu " +
    "(sujets, mots-clés, statut, coût) et du plan éditorial (actions proposées, mots-clés, pages visées). Site : null = site de la conversation, sinon tous les sites. " +
    "Chaque document porte son id et son siteId : ce sont ceux qu'attend supprimer_document_redaction (groupe suppressions, via charger_outils) (documentId, siteId). " +
    "Pour l'originalité des pages déjà publiées, utilisez lire_originalite.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    documentId: z.string().min(1).max(64).nullable().describe("Identifiant d'un document (pris dans la liste) pour en lire le détail et les versions ; null = liste des documents."),
    recherche: z.string().max(200).nullable().describe("Texte cherché dans le titre ou le mot-clé des documents (liste seulement) ; null = pas de recherche."),
    statut: z.enum(WRITING_DOC_STATUSES).nullable().describe("Ne lister que les documents de ce statut (GENERATING, DRAFT, IN_REVIEW, VALIDATED) ; null = tous."),
    type: z.enum(WRITING_DOC_TYPES).nullable().describe("Ne lister que ce type (ARTICLE, OPTIMIZED_PAGE, OTHER) ; null = tous."),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => (e.documentId ? `Document de rédaction ${e.documentId}` : "Documents de rédaction"),
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const portee = siteDePortee(ctx, e.siteId);
    if (portee) {
      const r = await resoudreSite(ctx, portee);
      if (!r.ok) return r.echec;
    }
    const maintenant = ctx.maintenant();
    const sites = await indexSites(ctx);

    // Détail d'un document.
    if (e.documentId) {
      const doc = await ctx.prisma.seoWritingDocument.findFirst({
        where: { id: e.documentId, ...(portee ? { siteId: portee } : {}) },
        select: {
          id: true,
          siteId: true,
          siteDomain: true,
          keyword: true,
          languageCode: true,
          title: true,
          type: true,
          status: true,
          sourceUrl: true,
          slug: true,
          seoTitle: true,
          metaDescription: true,
          wpPostId: true,
          wpStatus: true,
          wpSentAt: true,
          content: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      if (!doc) return echec("INTROUVABLE", "Aucun document de rédaction ne porte cet identifiant pour ce périmètre : relisez la liste (sans documentId).");
      const [versions, nbVersions, passages] = await Promise.all([
        ctx.prisma.seoWritingVersion.findMany({
          where: { documentId: doc.id },
          orderBy: { createdAt: "desc" },
          take: VERSIONS_MAX,
          select: { id: true, kind: true, label: true, title: true, content: true, createdAt: true },
        }),
        ctx.prisma.seoWritingVersion.count({ where: { documentId: doc.id } }),
        ctx.prisma.seoOriginalityRun.findMany({
          where: { documentId: doc.id },
          orderBy: { createdAt: "desc" },
          take: PASSAGES_MAX,
          select: { id: true, score: true, level: true, fromCache: true, costUsd: true, createdAt: true },
        }),
      ]);
      const mots = countWordsInHtml(doc.content);
      return reussite(
        {
          document: {
            id: doc.id,
            site: doc.siteId ? (sites.get(doc.siteId)?.nom ?? null) : null,
            siteId: doc.siteId,
            domaine: doc.siteDomain,
            titre: extrait(doc.title, 200),
            type: doc.type,
            typeLibelle: WRITING_DOC_TYPE_LABELS[doc.type],
            statut: doc.status,
            statutLibelle: WRITING_DOC_STATUS_LABELS[doc.status],
            motCleCible: extrait(doc.keyword, 120),
            langue: doc.languageCode,
            nombreMots: mots,
            pageSource: extrait(doc.sourceUrl, 200),
            slug: extrait(doc.slug, 120),
            titreSeo: extrait(doc.seoTitle, 200),
            metaDescription: extrait(doc.metaDescription, 200),
            wordpress: { articleId: doc.wpPostId, statut: doc.wpStatus, dernierEnvoi: iso(doc.wpSentAt) },
            creeLe: iso(doc.createdAt),
            modifieLe: iso(doc.updatedAt),
            extraitTexte: extrait(htmlToText(doc.content), 300),
          },
          originalite: {
            dernierPassage: passages[0]
              ? {
                  score: passages[0].score,
                  niveau: passages[0].level,
                  niveauLibelle: libelleNiveau(passages[0].level),
                  date: iso(passages[0].createdAt),
                  perime: doc.updatedAt.getTime() > passages[0].createdAt.getTime(),
                }
              : null,
            historique: passages.map((p) => ({ score: p.score, niveau: p.level, date: iso(p.createdAt), depuisCache: p.fromCache, coutUsd: arrondi(p.costUsd, 4) })),
          },
          versions: listeBornee(
            versions.map((v) => ({
              id: v.id,
              type: v.kind,
              typeLibelle: WRITING_VERSION_KIND_LABELS[v.kind],
              libelle: extrait(v.label, 100),
              titre: extrait(v.title, 200),
              nombreMots: countWordsInHtml(v.content),
              tailleCaracteres: v.content.length,
              extrait: extrait(htmlToText(v.content), 300),
              date: iso(v.createdAt),
            })),
            nbVersions,
          ),
        },
        `Document « ${doc.status} », ${mots} mots, ${nbVersions} version(s)`,
      );
    }

    // Liste des documents.
    const limite = valeurBornee(e.limite, 10, 20);
    const q = e.recherche?.trim();
    const where = {
      ...filtreSite(portee),
      ...(e.statut ? { status: e.statut } : {}),
      ...(e.type ? { type: e.type } : {}),
      ...(q ? { OR: [{ title: { contains: q } }, { keyword: { contains: q } }] } : {}),
    };
    const [docs, total, parStatut] = await Promise.all([
      ctx.prisma.seoWritingDocument.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: limite,
        select: { id: true, siteId: true, keyword: true, title: true, type: true, status: true, content: true, wpStatus: true, createdAt: true, updatedAt: true },
      }),
      ctx.prisma.seoWritingDocument.count({ where }),
      ctx.prisma.seoWritingDocument.groupBy({ by: ["status"], where: filtreSite(portee), _count: { _all: true } }),
    ]);
    const ids = docs.map((d) => d.id);
    const passages = ids.length
      ? await ctx.prisma.seoOriginalityRun.findMany({
          where: { documentId: { in: ids } },
          orderBy: { createdAt: "desc" },
          take: ids.length * 3,
          select: { documentId: true, score: true, level: true, createdAt: true },
        })
      : [];
    const dernier = new Map<string, (typeof passages)[number]>();
    for (const p of passages) if (!dernier.has(p.documentId)) dernier.set(p.documentId, p);

    // Stratégies et plan éditorial : seulement quand le périmètre est un site.
    let strategies: unknown = null;
    let planEditorial: unknown = null;
    if (portee) {
      const [lignes, nbStrategies, plan, nbPlan, nbPlanActif] = await Promise.all([
        ctx.prisma.seoContentStrategy.findMany({
          where: { siteId: portee },
          orderBy: { createdAt: "desc" },
          take: 4,
          select: { id: true, seeds: true, status: true, result: true, costUsd: true, error: true, createdAt: true, completedAt: true },
        }),
        ctx.prisma.seoContentStrategy.count({ where: { siteId: portee } }),
        ctx.prisma.seoEditorialPlan.findMany({
          where: { siteId: portee, expiresAt: { gt: maintenant } },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, action: true, keyword: true, targetUrl: true, createdAt: true, expiresAt: true },
        }),
        ctx.prisma.seoEditorialPlan.count({ where: { siteId: portee } }),
        ctx.prisma.seoEditorialPlan.count({ where: { siteId: portee, expiresAt: { gt: maintenant } } }),
      ]);
      strategies = listeBornee(
        lignes.map((s) => {
          const resultat = lireJson(s.result);
          const sujets = resultat && typeof resultat === "object" && Array.isArray((resultat as { topics?: unknown }).topics) ? (resultat as { topics: unknown[] }).topics.length : null;
          const graines = lireJson(s.seeds);
          return {
            id: s.id,
            statut: s.status,
            statutLibelle: isContentStrategyStatus(s.status) ? CONTENT_STRATEGY_STATUS_LABELS[s.status] : s.status,
            motsClesDeDepart: Array.isArray(graines) ? graines.filter((g): g is string => typeof g === "string").slice(0, 5).map((g) => extrait(g, 80)) : [],
            sujets,
            coutUsd: arrondi(s.costUsd, 4),
            erreur: extrait(s.error, 200),
            creeeLe: iso(s.createdAt),
            terminee: iso(s.completedAt),
          };
        }),
        nbStrategies,
      );
      planEditorial = {
        total: nbPlan,
        actifs: nbPlanActif,
        recents: plan.map((p) => ({ id: p.id, action: extrait(p.action, 80), motCle: extrait(p.keyword, 120), pageVisee: extrait(p.targetUrl, 200), creeLe: iso(p.createdAt), expireLe: iso(p.expiresAt) })),
      };
    }

    const elements = docs.map((d) => {
      const p = dernier.get(d.id);
      return {
        id: d.id,
        siteId: d.siteId,
        site: d.siteId ? (sites.get(d.siteId)?.nom ?? null) : null,
        titre: extrait(d.title, 120),
        type: d.type,
        statut: d.status,
        motCleCible: extrait(d.keyword, 80),
        nombreMots: countWordsInHtml(d.content),
        originalite: p
          ? { score: p.score, niveau: p.level, niveauLibelle: libelleNiveau(p.level), date: iso(p.createdAt), perime: d.updatedAt.getTime() > p.createdAt.getTime() }
          : null,
        wordpress: d.wpStatus,
        modifieLe: iso(d.updatedAt),
      };
    });
    const nonAnalyses = elements.filter((d) => d.originalite === null).length;
    const peuOriginaux = elements.filter((d) => d.originalite && d.originalite.niveau !== "good").length;
    return reussite(
      {
        documents: listeBornee(elements, total),
        parStatut: Object.fromEntries(parStatut.map((g) => [g.status, g._count._all])),
        affiches: { sansScoreOriginalite: nonAnalyses, originaliteAFaible: peuOriginaux },
        strategiesContenu: strategies,
        planEditorial,
      },
      `${total} document(s) de rédaction, ${peuOriginaux} à originalité à surveiller ou faible, ${nonAnalyses} sans score`,
    );
  },
});

// ── 2. lire_originalite ───────────────────────────────────────

export const lireOriginalite = definirOutil({
  nom: "lire_originalite",
  groupe: "redaction-contenu",
  libelle: "Lecture de l'originalité des pages publiées",
  description:
    "Originalité des pages DÉJÀ PUBLIÉES d'un site (analyse du contenu des pages) : dernier scan (statut, origine, pages prévues, lues, notées, erreur), score moyen, répartition par niveau " +
    "(Original / À surveiller / Peu original), pages illisibles et les PIRES pages (score le plus bas : adresse, titre, mots, score, niveau, nombre de doublons). " +
    "À utiliser pour « mes pages sont-elles assez originales ? », « quelles pages sont les plus proches d'autres textes ? ». Site requis (null = site de la conversation). " +
    "Filtre `niveau` pour ne voir que les pages d'un niveau. Pour les documents en cours de rédaction, utilisez lire_documents_redaction.",
  genre: "LECTURE",
  schema: z.object({
    siteId: schemaSiteIdFacultatif,
    niveau: z.enum(NIVEAUX).nullable().describe("Ne lister que les pages de ce niveau (good = original, watch = à surveiller, low = peu original) ; null = les pires pages, tous niveaux."),
    limite: schemaLimite(20, 10),
  }),
  resumer: (e) => `Originalité des pages publiées${e.siteId ? ` du site ${e.siteId}` : ""}`,
  executer: async (e, ctx): Promise<ResultatExecution<Donnees>> => {
    const r = await resoudreSite(ctx, e.siteId);
    if (!r.ok) return r.echec;
    const site = r.site;
    const limite = valeurBornee(e.limite, 10, 20);
    const [dernierScan, scanFini] = await Promise.all([
      ctx.prisma.seoPageOriginalityScan.findFirst({
        where: { siteId: site.id },
        orderBy: { startedAt: "desc" },
        select: { id: true, status: true, origin: true, pagesPlanned: true, pagesRead: true, pagesScored: true, error: true, startedAt: true, finishedAt: true },
      }),
      ctx.prisma.seoPageOriginalityScan.findFirst({
        where: { siteId: site.id, status: "DONE" },
        orderBy: { startedAt: "desc" },
        select: { id: true, startedAt: true, finishedAt: true },
      }),
    ]);
    const scanResume = dernierScan
      ? {
          id: dernierScan.id,
          statut: dernierScan.status,
          origine: dernierScan.origin,
          pagesPrevues: dernierScan.pagesPlanned,
          pagesLues: dernierScan.pagesRead,
          pagesNotees: dernierScan.pagesScored,
          erreur: extrait(dernierScan.error, 200),
          debut: iso(dernierScan.startedAt),
          fin: iso(dernierScan.finishedAt),
        }
      : null;
    if (!scanFini) {
      return reussite(
        { site: { id: site.id, nom: site.nom, domaine: site.domaine }, dernierScan: scanResume, analyse: null, pagesLesMoinsOriginales: listeBornee([], 0), note: "Aucun scan d'originalité terminé pour ce site." },
        scanResume ? `Aucun scan terminé (dernier : ${scanResume.statut})` : "Aucun scan d'originalité pour ce site",
      );
    }
    const base = { scanId: scanFini.id };
    const filtre = { ...base, score: { not: null }, ...(e.niveau ? { level: e.niveau } : {}) };
    const [pires, totalFiltre, moyenne, parNiveau, illisibles, total] = await Promise.all([
      ctx.prisma.seoPageOriginality.findMany({
        where: filtre,
        orderBy: [{ score: "asc" }, { url: "asc" }],
        take: limite,
        select: { url: true, title: true, wordCount: true, score: true, level: true, duplicates: true },
      }),
      ctx.prisma.seoPageOriginality.count({ where: filtre }),
      ctx.prisma.seoPageOriginality.aggregate({ where: { ...base, score: { not: null } }, _avg: { score: true }, _count: { _all: true } }),
      ctx.prisma.seoPageOriginality.groupBy({ by: ["level"], where: { ...base, score: { not: null } }, _count: { _all: true } }),
      ctx.prisma.seoPageOriginality.count({ where: { ...base, score: null } }),
      ctx.prisma.seoPageOriginality.count({ where: base }),
    ]);
    const repartition = Object.fromEntries(parNiveau.map((g) => [g.level ?? "inconnu", g._count._all]));
    return reussite(
      {
        site: { id: site.id, nom: site.nom, domaine: site.domaine },
        dernierScan: scanResume,
        analyse: {
          scanId: scanFini.id,
          date: iso(scanFini.finishedAt ?? scanFini.startedAt),
          pagesTotal: total,
          pagesNotees: moyenne._count._all,
          pagesIllisibles: illisibles,
          scoreMoyen: arrondi(moyenne._avg.score, 1),
          repartitionParNiveau: repartition,
          scanPlusRecentDifferent: dernierScan !== null && dernierScan.id !== scanFini.id,
        },
        pagesLesMoinsOriginales: listeBornee(
          pires.map((p) => {
            const doublons = lireJson(p.duplicates);
            return {
              adresse: extrait(p.url, 120),
              titre: extrait(p.title, 100),
              mots: p.wordCount,
              score: p.score,
              niveau: p.level,
              niveauLibelle: libelleNiveau(p.level),
              doublons: Array.isArray(doublons) ? doublons.length : 0,
            };
          }),
          totalFiltre,
        ),
      },
      `${moyenne._count._all} page(s) notée(s), score moyen ${arrondi(moyenne._avg.score, 1) ?? "—"}, ${illisibles} illisible(s)`,
    );
  },
});
