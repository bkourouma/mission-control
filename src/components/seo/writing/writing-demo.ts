/**
 * Données de démonstration de l'assistant de rédaction : aucun réseau, 100 % déterministes.
 *
 * `createDemoWritingApi` garde son état en mémoire, propre à chaque instance (rien n'est partagé entre deux instances
 * ni conservé après un rechargement de la page). Les flux de texte s'arrêtent proprement quand le signal est annulé.
 * Deux mots-clés permettent de voir les erreurs de service : « plafond » (402, plafond de dépense IA atteint) et
 * « sans-ia » (503, IA non configurée).
 */
import { ApiError } from "@/lib/api-client";
import { REWRITE_MAX_PASSAGES, type OriginalityRun, type RewriteProposal, type RewriteQuoteView, type RewriteResult } from "@/lib/seo/originality/types";
import { planInternalLinks, type LinkIndexPage } from "@/lib/seo/writing/internal-links";
import {
  countWordsInHtml,
  emptyBrief,
  htmlToText,
  normalizeKeyword,
  toPageSuggestions,
  toTitleDescriptionProposals,
  topicIdFromLabel,
  type ContentBrief,
  type ContentScores,
  type SiteWritingProfile,
  type WritingDocumentDto,
  type WritingDocumentSummary,
  type WritingVersionDto,
  type WritingVersionSummary,
} from "@/lib/seo/writing/types";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";
import type { BriefRequest, ExportFormat, PageOptimizationResult, WritingApi, WritingExportFile } from "./api-types";
import type { GenerationQuote } from "./generation-logic";

/* -------------------------------------------------------------------------- */
/* Jeux de données                                                             */
/* -------------------------------------------------------------------------- */

const DEMO_SITE_ID = "demo-site";
const DEMO_SITE_DOMAIN = "atelier-numerique.example";
const DEMO_AUTHOR = "Équipe Atelier Numérique";
/** Coûts estimés des appels IA de l'originalité en mode démonstration (dollars). */
const DEMO_PARAPHRASE_COST_USD = 0.003;

/**
 * Devis de démonstration (aucun calcul ni appel) : les panneaux ne les lisent pas en démonstration (ils affichent
 * « Démonstration : aucun appel payant »), ils respectent seulement le contrat de `WritingApi`.
 */
function demoBriefQuote(keyword: string): BriefQuoteView {
  return {
    keyword,
    serp: { cached: false, collectedAt: null, usd: 0 },
    ai: { model: "démonstration", perCallUsd: 0, usd: 0 },
    totalUsd: 0,
    remainingAiUsd: null,
    block: null,
  };
}
const DEMO_ARTICLE_QUOTE: GenerationQuote = { maxCostUsd: 0, firstAttemptMaxCostUsd: 0, remainingUsd: null, blocked: null };
const DEMO_REWRITE_COST_PER_PASSAGE_USD = 0.001;

/** Date du dernier audit terminé du site de démonstration. */
const DEMO_AUDIT_FINISHED_AT = "2026-11-12T09:30:00.000Z";

function demoPage(path: string, title: string, metaDescription: string, inlinks: number, keywords: string[]): LinkIndexPage {
  return {
    url: `https://${DEMO_SITE_DOMAIN}${path}`,
    finalUrl: null,
    title,
    h1: title,
    metaDescription,
    inlinks,
    linkRank: 40,
    indexable: true,
    statusCode: 200,
    redirectChain: [],
    canonical: null,
    fetchError: null,
    blockedByRobots: false,
    contentType: "text/html",
    keywords,
  };
}

/** Pages du dernier audit du site de démonstration (les liens proposés sont calculés sur elles par le vrai moteur de maillage). */
export const DEMO_LINK_PAGES: readonly LinkIndexPage[] = [
  demoPage("/blog/vitesse-de-chargement-core-web-vitals", "Vitesse de chargement et Core Web Vitals : le guide", "Mesurez et améliorez la vitesse de vos pages.", 14, ["core web vitals"]),
  demoPage("/blog/backlinks-liens-entrants", "Backlinks : comprendre et obtenir des liens entrants", "Comment trouver, évaluer et obtenir des backlinks de qualité.", 9, ["backlinks"]),
  demoPage("/blog/search-console-prise-en-main", "Search Console : prise en main pas à pas", "Configurez la Search Console et lisez ses rapports.", 12, ["search console"]),
  demoPage("/blog/balises-title-meta-descriptions", "Balises title et méta descriptions : bien les rédiger", "Rédigez des titres et des descriptions qui donnent envie de cliquer.", 6, ["balises title"]),
  demoPage("/services/referencement", "Accompagnement en référencement naturel", "Un accompagnement sur mesure pour gagner en visibilité.", 20, ["référencement naturel"]),
  demoPage("/blog/plan-d-action-seo", "Plan d’action SEO : prioriser les corrections", "Classez vos chantiers SEO selon leur effet et leur effort.", 4, ["plan d’action seo"]),
];

/** Nombre maximal de versions conservées par document (la plus ancienne, la première, n'est jamais supprimée). */
export const DEMO_MAX_VERSIONS = 50;

export const DEMO_DOCUMENT_IDS = {
  article: "demo-doc-1",
  draft: "demo-doc-2",
  optimizedPage: "demo-doc-3",
  inReview: "demo-doc-4",
} as const;

export const DEMO_PROFILE: SiteWritingProfile = {
  activity: "Agence de marketing numérique spécialisée dans le référencement naturel des PME.",
  audience: "Dirigeants de PME et responsables marketing, peu familiers du vocabulaire technique.",
  tone: 4,
  avoidWords: ["révolutionnaire", "incontournable", "booster"],
  instructions:
    "Vouvoyer le lecteur. Illustrer chaque conseil par un exemple concret. Éviter les superlatifs et les promesses de résultat.",
};

const SOURCE_PAGES = [
  { slug: "audit-seo-guide-complet", title: "Audit SEO : le guide complet", wordCount: 2140 },
  { slug: "realiser-un-audit-seo", title: "Comment réaliser un audit SEO en 7 étapes", wordCount: 1680 },
  { slug: "checklist-audit-technique", title: "Checklist d'audit technique pour votre site", wordCount: 1320 },
  { slug: "outils-audit-seo", title: "Les meilleurs outils pour auditer un site", wordCount: 1890 },
  { slug: "audit-seo-prix", title: "Audit SEO : tarifs et prestations", wordCount: 980 },
  { slug: "erreurs-seo-frequentes", title: "Les erreurs SEO les plus fréquentes", wordCount: 1540 },
] as const;

const sourceUrl = (index: number) => `https://www.${SOURCE_PAGES[index].slug}.example/`;

export const DEMO_BRIEF: ContentBrief = {
  keyword: "audit seo",
  wordCount: { min: 900, target: 1400, max: 1900 },
  terms: [
    { term: "audit seo", weight: 0.95, occurrences: 8 },
    { term: "référencement naturel", weight: 0.8, occurrences: 5 },
    { term: "indexation", weight: 0.72, occurrences: 4 },
    { term: "crawl", weight: 0.7, occurrences: 3 },
    { term: "balise title", weight: 0.65, occurrences: 3 },
    { term: "backlinks", weight: 0.6, occurrences: 3 },
    { term: "Search Console", weight: 0.6, occurrences: 3 },
    { term: "méta description", weight: 0.58, occurrences: 2 },
    { term: "vitesse de chargement", weight: 0.55, occurrences: 2 },
    { term: "contenu dupliqué", weight: 0.55, occurrences: 2 },
    { term: "intention de recherche", weight: 0.5, occurrences: 2 },
    { term: "maillage interne", weight: 0.5, occurrences: 2 },
    { term: "Core Web Vitals", weight: 0.48, occurrences: 2 },
    { term: "plan d'action", weight: 0.45, occurrences: 2 },
    { term: "sitemap", weight: 0.4, occurrences: 1 },
  ],
  questions: [
    "Qu'est-ce qu'un audit SEO et à quoi sert-il ?",
    "Combien de temps dure un audit SEO complet ?",
    "Quels outils utiliser pour auditer un site ?",
    "À quelle fréquence faut-il refaire un audit SEO ?",
    "Comment prioriser les corrections après un audit ?",
  ],
  outline: [
    { level: 2, title: "Pourquoi réaliser un audit SEO ?" },
    { level: 2, title: "Les volets d'un audit SEO complet" },
    { level: 3, title: "L'analyse technique" },
    { level: 3, title: "L'analyse du contenu" },
    { level: 3, title: "L'analyse de la popularité" },
    { level: 2, title: "Comment prioriser les corrections ?" },
    { level: 2, title: "Quels outils utiliser ?" },
    { level: 2, title: "Après l'audit : suivre les résultats" },
  ],
  readability: { index: 58, level: "fairly_hard" },
  topics: [
    {
      id: "definition",
      label: "Définition et objectifs",
      terms: ["audit seo", "référencement naturel", "diagnostic", "objectifs"],
      urls: [sourceUrl(0), sourceUrl(1), sourceUrl(4), sourceUrl(5)],
      pageCount: 4,
    },
    {
      id: "technique",
      label: "Analyse technique",
      terms: ["crawl", "indexation", "vitesse de chargement", "balise canonical", "sitemap", "erreurs 404"],
      urls: [sourceUrl(0), sourceUrl(1), sourceUrl(2), sourceUrl(3), sourceUrl(5)],
      pageCount: 5,
    },
    {
      id: "contenu",
      label: "Qualité du contenu",
      terms: ["balise title", "méta description", "contenu dupliqué", "intention de recherche", "maillage interne"],
      urls: [sourceUrl(0), sourceUrl(1), sourceUrl(5)],
      pageCount: 3,
    },
    {
      id: "popularite",
      label: "Popularité et netlinking",
      terms: ["backlinks", "netlinking", "autorité de domaine", "liens toxiques"],
      urls: [sourceUrl(0), sourceUrl(3)],
      pageCount: 2,
    },
    {
      id: "outils",
      label: "Outils d'audit",
      terms: ["Search Console", "Screaming Frog", "Semrush", "Lighthouse"],
      urls: [sourceUrl(1), sourceUrl(2), sourceUrl(3), sourceUrl(4)],
      pageCount: 4,
    },
    {
      id: "plan",
      label: "Plan d'action et priorités",
      terms: ["priorisation", "quick wins", "plan d'action", "suivi des positions"],
      urls: [sourceUrl(0), sourceUrl(1), sourceUrl(4)],
      pageCount: 3,
    },
  ],
  tone: 4,
  sources: SOURCE_PAGES.map((page, index) => ({
    url: sourceUrl(index),
    title: page.title,
    wordCount: page.wordCount,
    readAt: "2026-10-20T08:30:00.000Z",
  })),
};

const ARTICLE_HTML =
  "<h2>Pourquoi réaliser un audit SEO ?</h2>" +
  "<p>Un audit SEO est un diagnostic complet de votre site : il mesure ce qui freine votre référencement naturel et indique par où commencer. " +
  "Sans lui, on optimise à l’aveugle ; avec lui, on dispose d’une feuille de route claire, hiérarchisée par impact.</p>" +
  "<p>Il répond à trois questions simples : Google peut-il explorer vos pages, comprend-il leur contenu, et les juge-t-il dignes de confiance ? " +
  "Chacune correspond à un volet de l’analyse.</p>" +
  "<h2>Les volets d’un audit SEO complet</h2>" +
  "<h3>L’analyse technique</h3>" +
  "<p>Le crawl du site révèle les erreurs 404, les redirections en chaîne, les balises canonical mal posées et les pages bloquées par le fichier robots.txt. " +
  "Vérifiez ensuite l’indexation dans la Search Console : une page absente de l’index ne génère aucun trafic. " +
  "La vitesse de chargement et les Core Web Vitals complètent ce volet.</p>" +
  "<h3>L’analyse du contenu</h3>" +
  "<p>Chaque page doit répondre à une intention de recherche précise. Contrôlez les balises title et les méta descriptions, repérez les contenus dupliqués " +
  "et vérifiez que le mot-clé visé figure dans les intertitres. Un bon maillage interne aide aussi Google à comprendre la structure du site.</p>" +
  "<h3>L’analyse de la popularité</h3>" +
  "<p>Les backlinks restent un signal fort. Listez les sites qui pointent vers vous, repérez les liens toxiques et comparez votre profil à celui de vos concurrents. " +
  'Notre <a href="/services/referencement">accompagnement en référencement</a> détaille cette démarche.</p>' +
  '<img src="/images/audit-seo-volets.png" alt="Schéma des trois volets d’un audit SEO">' +
  "<h2>Comment prioriser les corrections ?</h2>" +
  "<p>Classez chaque problème selon deux critères : l’effet attendu sur le trafic et l’effort nécessaire. Les quick wins, comme une balise title manquante " +
  "ou un sitemap obsolète, passent en premier. Les chantiers lourds, comme la refonte de l’arborescence, entrent dans un plan d’action daté.</p>" +
  "<h2>Quels outils utiliser ?</h2>" +
  "<p>La Search Console est gratuite et indispensable. Screaming Frog explore le site comme un robot, Lighthouse mesure la performance et Semrush compare " +
  "votre visibilité à celle du marché. Aucun outil ne remplace le regard d’un expert, mais ensemble ils couvrent l’essentiel.</p>" +
  "<h2>Après l’audit : suivre les résultats</h2>" +
  "<p>Un audit n’a de valeur que s’il est suivi d’actions. Planifiez un nouveau contrôle tous les six mois et suivez vos positions chaque semaine " +
  "afin de mesurer l’effet de chaque correction.</p>";

const ARTICLE_SECTIONS = ARTICLE_HTML.split(/(?=<h2>)/);

const OPTIMIZED_PAGE_HTML =
  "<h2>Référencement naturel pour les PME</h2>" +
  "<p>Nous aidons les petites et moyennes entreprises à gagner en visibilité sur Google. Notre équipe analyse votre site, corrige ce qui bloque " +
  "et construit avec vous une stratégie de contenu durable.</p>" +
  "<h2>Notre méthode</h2>" +
  "<p>Chaque mission commence par un état des lieux. Nous proposons ensuite un plan d’action chiffré, suivi mois après mois. " +
  "Vous gardez la main sur les priorités et vous comprenez ce que nous faisons.</p>" +
  '<p>Pour en savoir plus, consultez notre <a href="/contact">page de contact</a>.</p>';

const REVIEW_HTML =
  "<h2>Qu’est-ce que le maillage interne ?</h2>" +
  "<p>Le maillage interne désigne l’ensemble des liens qui relient les pages d’un même site. Il guide les visiteurs et aide les robots à explorer " +
  "chaque section.</p>" +
  "<h2>Comment le construire ?</h2>" +
  "<p>Partez de vos pages les plus importantes et faites pointer vers elles des liens depuis des contenus proches. Choisissez des textes de lien " +
  "explicites, qui décrivent la page de destination.</p>" +
  '<p>Retrouvez un exemple concret dans <a href="/blog/audit-seo">notre guide de l’audit SEO</a>.</p>';

function adaptBriefTo(keyword: string, from: ContentBrief = DEMO_BRIEF): ContentBrief {
  const clean = keyword.trim();
  if (!clean || normalizeKeyword(clean) === normalizeKeyword(from.keyword)) return structuredClone(from);
  const escaped = JSON.stringify(clean).slice(1, -1);
  const adapted = JSON.parse(JSON.stringify(from).replace(/audit seo/gi, () => escaped)) as ContentBrief;
  adapted.sources = structuredClone(from.sources); // les pages lues gardent leur titre d'origine
  return adapted;
}

const BASE_TIME = Date.parse("2026-10-20T09:00:00.000Z");
const iso = (minutes: number) => new Date(BASE_TIME + minutes * 60_000).toISOString();

function documentOf(
  index: number,
  fields: Pick<WritingDocumentDto, "keyword" | "title" | "type" | "status" | "brief" | "content" | "sourceUrl"> & { created: number; updated: number },
): WritingDocumentDto {
  const { created, updated, ...rest } = fields;
  return {
    id: `demo-doc-${index}`,
    siteId: DEMO_SITE_ID,
    siteDomain: DEMO_SITE_DOMAIN,
    locationCode: 2250,
    languageCode: "fr",
    author: DEMO_AUTHOR,
    createdAt: iso(created),
    updatedAt: iso(updated),
    ...rest,
  };
}

export const DEMO_DOCUMENTS: readonly WritingDocumentDto[] = [
  documentOf(1, {
    keyword: "audit seo",
    title: "Audit SEO : méthode complète en 7 étapes",
    type: "ARTICLE",
    status: "DRAFT",
    brief: DEMO_BRIEF,
    content: ARTICLE_HTML,
    sourceUrl: null,
    created: 0,
    updated: 190,
  }),
  documentOf(2, {
    keyword: "stratégie de contenu",
    title: "",
    type: "ARTICLE",
    status: "DRAFT",
    brief: emptyBrief("stratégie de contenu"),
    content: "",
    sourceUrl: null,
    created: 300,
    updated: 300,
  }),
  documentOf(3, {
    keyword: "référencement naturel",
    title: "Page optimisée : référencement naturel pour les PME",
    type: "OPTIMIZED_PAGE",
    status: "DRAFT",
    brief: adaptBriefTo("référencement naturel"),
    content: OPTIMIZED_PAGE_HTML,
    sourceUrl: `https://www.${DEMO_SITE_DOMAIN}/services/referencement`,
    created: 600,
    updated: 640,
  }),
  documentOf(4, {
    keyword: "maillage interne",
    title: "Maillage interne : bien relier les pages de votre site",
    type: "ARTICLE",
    status: "IN_REVIEW",
    brief: adaptBriefTo("maillage interne"),
    content: REVIEW_HTML,
    sourceUrl: null,
    created: 900,
    updated: 1020,
  }),
];

function versionOf(
  index: number,
  documentId: string,
  kind: WritingVersionDto["kind"],
  label: string | null,
  title: string,
  content: string,
  minutes: number,
): WritingVersionDto {
  return { id: `demo-ver-${index}`, documentId, kind, label, title, content, createdAt: iso(minutes) };
}

const ARTICLE_TITLE = DEMO_DOCUMENTS[0].title;
const REVIEW_TITLE = DEMO_DOCUMENTS[3].title;

export const DEMO_VERSIONS: readonly WritingVersionDto[] = [
  versionOf(1, DEMO_DOCUMENT_IDS.article, "AI_GENERATION", "Première génération", ARTICLE_TITLE, ARTICLE_SECTIONS.slice(0, 2).join(""), 20),
  versionOf(2, DEMO_DOCUMENT_IDS.article, "MANUAL_SAVE", "Ajout de l’analyse technique", ARTICLE_TITLE, ARTICLE_SECTIONS.slice(0, 3).join(""), 80),
  versionOf(3, DEMO_DOCUMENT_IDS.article, "AI_COMMAND", "Reformulation de l’introduction", ARTICLE_TITLE, ARTICLE_SECTIONS.slice(0, 4).join(""), 140),
  versionOf(4, DEMO_DOCUMENT_IDS.article, "MANUAL_SAVE", null, ARTICLE_TITLE, ARTICLE_HTML, 190),
  versionOf(5, DEMO_DOCUMENT_IDS.inReview, "AI_GENERATION", "Première génération", REVIEW_TITLE, REVIEW_HTML.split(/(?=<h2>)/)[0], 910),
  versionOf(6, DEMO_DOCUMENT_IDS.inReview, "MANUAL_SAVE", "Prêt pour la relecture", REVIEW_TITLE, REVIEW_HTML, 1020),
];

/** Retrouve une phrase dans le texte brut du premier document : positions toujours exactes. */
function locate(sentence: string, topicId: string) {
  const text = htmlToText(ARTICLE_HTML);
  const start = text.indexOf(sentence);
  if (start < 0) throw new Error(`Phrase de démonstration introuvable : ${sentence}`);
  return { start, end: start + sentence.length, text: sentence, topicId };
}

const TONE_FAR_SENTENCES = [
  "Sans lui, on optimise à l’aveugle ; avec lui, on dispose d’une feuille de route claire, hiérarchisée par impact.",
  "Aucun outil ne remplace le regard d’un expert, mais ensemble ils couvrent l’essentiel.",
];

/** Notes figées du premier document de démonstration (pour les tests d'écrans). */
export const DEMO_SCORES: ContentScores = {
  content: {
    score: 69,
    perTopic: [
      { topicId: "definition", label: "Définition et objectifs", score: 75, covered: true, termsFound: ["audit seo", "référencement naturel", "diagnostic"], termsMissing: ["objectifs"] },
      {
        topicId: "technique",
        label: "Analyse technique",
        score: 83,
        covered: true,
        termsFound: ["crawl", "indexation", "vitesse de chargement", "balise canonical", "sitemap"],
        termsMissing: ["erreurs 404"],
      },
      {
        topicId: "contenu",
        label: "Qualité du contenu",
        score: 80,
        covered: true,
        termsFound: ["balise title", "méta description", "contenu dupliqué", "intention de recherche"],
        termsMissing: ["maillage interne"],
      },
      { topicId: "popularite", label: "Popularité et netlinking", score: 50, covered: true, termsFound: ["backlinks", "liens toxiques"], termsMissing: ["netlinking", "autorité de domaine"] },
      { topicId: "outils", label: "Outils d'audit", score: 100, covered: true, termsFound: ["Search Console", "Screaming Frog", "Semrush", "Lighthouse"], termsMissing: [] },
      { topicId: "plan", label: "Plan d'action et priorités", score: 25, covered: false, termsFound: ["quick wins"], termsMissing: ["priorisation", "plan d'action", "suivi des positions"] },
    ],
  },
  seo: {
    score: 80,
    checks: [
      { id: "keyword_in_title", label: "Mot-clé cible dans le titre", status: "pass", detail: "Le titre contient le mot-clé cible." },
      { id: "keyword_in_intro", label: "Mot-clé cible dans l'introduction", status: "pass", detail: "Le mot-clé apparaît dès l'introduction." },
      { id: "keyword_in_h2", label: "Mot-clé cible dans un intertitre H2", status: "pass", detail: "Un intertitre H2 contient le mot-clé." },
      {
        id: "recommended_terms",
        label: "Termes recommandés présents",
        status: "warn",
        detail: "9 termes recommandés sur 15 sont présents : ajoutez ceux qui manquent.",
      },
      { id: "title_present", label: "Titre renseigné", status: "pass", detail: "Le document a un titre." },
      { id: "title_length", label: "Longueur du titre", status: "pass", detail: "Le titre fait 40 caractères : longueur adaptée." },
      { id: "image_alts", label: "Textes alternatifs des images", status: "pass", detail: "Toutes les images ont un texte alternatif." },
      { id: "internal_links", label: "Liens internes", status: "warn", detail: "Un seul lien interne : ajoutez-en un autre vers une page proche." },
      { id: "keyword_stuffing", label: "Densité du mot-clé (bourrage)", status: "pass", detail: "Densité du mot-clé de 1,6 % : naturelle." },
      {
        id: "length_in_range",
        label: "Longueur du texte dans la fourchette conseillée",
        status: "fail",
        detail: "Environ 400 mots : hors de la fourchette conseillée (900 à 1900).",
      },
    ],
  },
  readability: { index: 54.3, level: "fairly_hard", label: "Assez difficile", targetIndex: 58, topAverage: 58 },
  tone: {
    level: 4,
    label: "Soutenu",
    targetLevel: 4,
    farSentences: TONE_FAR_SENTENCES.map((text) => ({ text, level: 2, distance: 2 })),
  },
  topics: {
    sentences: [
      locate("Un audit SEO est un diagnostic complet de votre site : il mesure ce qui freine votre référencement naturel et indique par où commencer.", "definition"),
      locate("Vérifiez ensuite l’indexation dans la Search Console : une page absente de l’index ne génère aucun trafic.", "technique"),
      locate("Les backlinks restent un signal fort.", "popularite"),
      locate("La Search Console est gratuite et indispensable.", "outils"),
    ],
    missingTopicIds: ["plan"],
  },
};

/* -------------------------------------------------------------------------- */
/* Textes produits                                                             */
/* -------------------------------------------------------------------------- */

const PARAGRAPHS = [
  (k: string, t: string) =>
    `Pour bien comprendre ${k}, il faut partir de la réalité de votre site : ce que Google voit, ce que vos visiteurs lisent et ce qui manque encore. Le terme « ${t} » revient souvent dans ce contexte.`,
  (k: string, t: string) =>
    `Concrètement, ${k} repose sur quelques gestes simples. Commencez par ${t}, vérifiez le résultat, puis passez au point suivant sans chercher à tout corriger d’un coup.`,
  (k: string, t: string) =>
    `Une erreur fréquente consiste à négliger ${t}. Pourtant, c’est souvent là que se trouvent les gains les plus rapides pour ${k}.`,
  (k: string, t: string) =>
    `Prenons un exemple : une PME de services qui reprend ${t} voit en quelques semaines ses pages mieux comprises. ${k.charAt(0).toUpperCase()}${k.slice(1)} devient alors un levier régulier, et non un projet ponctuel.`,
];

/** Article complet en HTML simple, bâti sur le plan du brief (ou sur le plan de démonstration). */
export function buildDemoArticleHtml(keyword: string, brief: ContentBrief): string {
  const outline = brief.outline.length > 0 ? brief.outline : adaptBriefTo(keyword).outline;
  const terms = brief.terms.length > 0 ? brief.terms.map((t) => t.term) : [keyword];
  const parts: string[] = [
    `<p>${keyword.charAt(0).toUpperCase()}${keyword.slice(1)} : voici l’essentiel à connaître, expliqué simplement et illustré d’exemples concrets pour votre activité.</p>`,
  ];
  outline.forEach((item, index) => {
    const tag = item.level === 3 ? "h3" : "h2";
    parts.push(`<${tag}>${escapeHtml(item.title)}</${tag}>`);
    parts.push(`<p>${escapeHtml(PARAGRAPHS[index % PARAGRAPHS.length](keyword, terms[index % terms.length]))}</p>`);
  });
  return parts.join("");
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** Proposition de démonstration pour une commande sur la sélection (texte brut). */
export function buildDemoCommandText(command: string, selection: string, question?: string): string {
  const clean = selection.trim().replace(/\s+/g, " ");
  switch (command) {
    case "rephrase":
      return `En d’autres termes, ${lowerFirst(clean)}`;
    case "expand":
      return `${clean}\n\nPour aller plus loin, prenons un exemple concret : une PME qui applique cette idée sur trois pages clés observe, en quelques semaines, des positions plus stables et un meilleur taux de clic.`;
    case "summarize":
      return `En résumé : ${clean.length > 140 ? `${clean.slice(0, 137).trimEnd()}…` : clean}`;
    case "continue":
      return `Dans la pratique, la suite logique consiste à vérifier ces points un par un, puis à noter les écarts constatés. Cette méthode simple évite de disperser vos efforts.`;
    case "ask":
      return `À propos de votre question « ${(question ?? "").trim()} » : le passage sélectionné insiste sur l’importance de la méthode. En démonstration, cette réponse est un texte d’exemple, sans appel à l’IA.`;
    default:
      return clean;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* -------------------------------------------------------------------------- */
/* Accès de démonstration                                                      */
/* -------------------------------------------------------------------------- */

const DOCUMENT_NOT_FOUND = "Document introuvable.";
const CAP_MESSAGE = "Le plafond mensuel de dépense IA est atteint. Relevez-le dans les Paramètres pour continuer.";
const NOT_CONFIGURED_MESSAGE = "L'IA n'est pas configurée : ajoutez une clé dans les Paramètres.";

function abortError(): Error {
  return new DOMException("Opération annulée.", "AbortError");
}

/** Attend `ms` ; renvoie `false` si le signal est annulé avant la fin. */
function wait(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Les erreurs de service sont déclenchées par le mot-clé (voir l'en-tête du fichier). */
function guardAi(keyword: string): void {
  const key = normalizeKeyword(keyword);
  if (key.includes("plafond")) throw new ApiError(402, CAP_MESSAGE);
  if (key.includes("sans-ia")) throw new ApiError(503, NOT_CONFIGURED_MESSAGE);
}

function toSummary(doc: WritingDocumentDto, versions: WritingVersionDto[]): WritingDocumentSummary {
  const last = versions.filter((v) => v.documentId === doc.id).at(-1);
  return {
    id: doc.id,
    siteId: doc.siteId,
    siteDomain: doc.siteDomain,
    keyword: doc.keyword,
    locationCode: doc.locationCode,
    languageCode: doc.languageCode,
    title: doc.title,
    type: doc.type,
    status: doc.status,
    sourceUrl: doc.sourceUrl,
    wordCount: countWordsInHtml(doc.content),
    lastVersion: last ? { id: last.id, kind: last.kind, label: last.label, createdAt: last.createdAt } : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toVersionSummary(version: WritingVersionDto): WritingVersionSummary {
  return {
    id: version.id,
    documentId: version.documentId,
    kind: version.kind,
    label: version.label,
    title: version.title,
    wordCount: countWordsInHtml(version.content),
    createdAt: version.createdAt,
  };
}

export function createDemoWritingApi(options: { latencyMs?: number; /** Site sans audit terminé : le panneau Liens internes l'indique. */ noAudit?: boolean } = {}): WritingApi {
  const latencyMs = Math.max(0, options.latencyMs ?? 350);
  const chunkDelayMs = latencyMs === 0 ? 0 : 30;

  let profile: SiteWritingProfile = structuredClone(DEMO_PROFILE);
  const documents: WritingDocumentDto[] = DEMO_DOCUMENTS.map((d) => structuredClone(d));
  const versions: WritingVersionDto[] = DEMO_VERSIONS.map((v) => structuredClone(v));
  let nextDocument = documents.length + 1;
  let nextVersion = versions.length + 1;
  let tick = 2000;
  const now = () => iso(tick++);

  const pause = async (signal?: AbortSignal) => {
    if (!(await wait(latencyMs, signal))) throw abortError();
  };

  const find = (documentId: string): WritingDocumentDto => {
    const doc = documents.find((d) => d.id === documentId);
    if (!doc) throw new ApiError(404, DOCUMENT_NOT_FOUND);
    return doc;
  };

  const findVersion = (documentId: string, versionId: string): WritingVersionDto => {
    find(documentId);
    const version = versions.find((v) => v.documentId === documentId && v.id === versionId);
    if (!version) throw new ApiError(404, "Version introuvable.");
    return version;
  };

  /** Ajoute une version en respectant la limite : au-delà, la plus ancienne après la première disparaît. */
  const pushVersion = (version: Omit<WritingVersionDto, "id" | "createdAt">): WritingVersionDto => {
    const created: WritingVersionDto = { ...version, id: `demo-ver-${nextVersion++}`, createdAt: now() };
    versions.push(created);
    const own = versions.filter((v) => v.documentId === version.documentId);
    if (own.length > DEMO_MAX_VERSIONS) {
      const toDrop = own[1];
      versions.splice(versions.indexOf(toDrop), 1);
    }
    return created;
  };

  const originalityRuns = new Map<string, OriginalityRun>();
  /** Contrôles communs du devis et du lancement d'une réécriture (404, 409 `run_stale`, 400), dans l'ordre du contrat. */
  const checkRewriteInput = (documentId: string, input: { runId: string; passageIndexes: number[] }) => {
    const doc = find(documentId);
    const run = originalityRuns.get(documentId);
    if (!run || run.id !== input.runId) throw new ApiError(404, "Relevé d'originalité introuvable.");
    if (run.contentHash !== hashOf(doc.content)) throw new ApiError(409, "Le texte a changé depuis cette analyse : relancez l'analyse avant de réécrire.");
    const indexes = [...new Set(input.passageIndexes)];
    if (indexes.length === 0 || indexes.length > REWRITE_MAX_PASSAGES || indexes.some((i) => !Number.isInteger(i) || i < 0 || i >= run.report.passages.length)) {
      throw new ApiError(400, `Choisissez entre 1 et ${REWRITE_MAX_PASSAGES} passages repris de cette analyse.`);
    }
    return { doc, run, indexes };
  };
  let nextOriginality = 1;
  /** Empreinte simple (non cryptographique) du contenu : suffit pour marquer un relevé de démonstration périmé. */
  const hashOf = (content: string): string => `${content.length}:${[...content].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`;

  async function* streamText(text: string, signal?: AbortSignal): AsyncGenerator<string> {
    if (!(await wait(latencyMs, signal))) return;
    const pieces = text.match(/\S+\s*|\s+/g) ?? [];
    for (let i = 0; i < pieces.length; i += 3) {
      if (signal?.aborted) return;
      if (!(await wait(chunkDelayMs, signal))) return;
      yield pieces.slice(i, i + 3).join("");
    }
  }

  return {
    demo: true,

    async getProfile() {
      await pause();
      return structuredClone(profile);
    },
    async saveProfile(next) {
      await pause();
      profile = structuredClone(next);
      return structuredClone(profile);
    },

    async listDocuments() {
      await pause();
      return [...documents]
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .map((d) => toSummary(d, versions));
    },
    async createDocument(request) {
      await pause();
      const keyword = request.keyword.trim();
      const stamp = now();
      const doc: WritingDocumentDto = {
        id: `demo-doc-${nextDocument++}`,
        siteId: DEMO_SITE_ID,
        siteDomain: DEMO_SITE_DOMAIN,
        keyword,
        locationCode: request.locationCode ?? 2250,
        languageCode: request.languageCode ?? "fr",
        title: request.title?.trim() ?? "",
        type: request.type ?? "ARTICLE",
        status: "DRAFT",
        brief: request.brief ? structuredClone(request.brief) : emptyBrief(keyword),
        content: "",
        sourceUrl: request.sourceUrl?.trim() ?? null,
        author: DEMO_AUTHOR,
        createdAt: stamp,
        updatedAt: stamp,
      };
      documents.push(doc);
      return structuredClone(doc);
    },
    async getDocument(documentId) {
      await pause();
      return structuredClone(find(documentId));
    },
    async updateDocument(documentId, request) {
      await pause();
      const doc = find(documentId);
      if (request.title !== undefined) doc.title = request.title;
      if (request.content !== undefined) doc.content = request.content;
      if (request.status !== undefined) doc.status = request.status;
      if (request.brief !== undefined) doc.brief = structuredClone(request.brief);
      // Champs de publication : une chaîne vide efface (comme le serveur).
      if (request.seoTitle !== undefined) doc.seoTitle = request.seoTitle || null;
      if (request.metaDescription !== undefined) doc.metaDescription = request.metaDescription || null;
      if (request.slug !== undefined) doc.slug = request.slug || null;
      if (request.authorName !== undefined) doc.authorName = request.authorName || null;
      if (request.authorBio !== undefined) doc.authorBio = request.authorBio || null;
      if (request.sources !== undefined) doc.sources = structuredClone(request.sources);
      doc.updatedAt = now();
      return structuredClone(doc);
    },
    async deleteDocument(documentId) {
      await pause();
      const doc = find(documentId);
      documents.splice(documents.indexOf(doc), 1);
      for (let i = versions.length - 1; i >= 0; i--) {
        if (versions[i].documentId === documentId) versions.splice(i, 1);
      }
    },

    async listVersions(documentId) {
      await pause();
      find(documentId);
      return versions
        .filter((v) => v.documentId === documentId)
        .map(toVersionSummary)
        .reverse();
    },
    async saveVersion(documentId, request) {
      await pause();
      const doc = find(documentId);
      const created = pushVersion({
        documentId,
        kind: request.kind,
        label: request.label?.trim() || null,
        title: request.title ?? doc.title,
        content: request.content,
      });
      return structuredClone(created);
    },
    async getVersion(documentId, versionId) {
      await pause();
      return structuredClone(findVersion(documentId, versionId));
    },
    async restoreVersion(documentId, versionId) {
      await pause();
      const version = findVersion(documentId, versionId);
      const doc = find(documentId);
      doc.content = version.content;
      doc.title = version.title;
      doc.updatedAt = now();
      return structuredClone(doc);
    },

    async quoteBrief(documentId, signal) {
      await pause(signal);
      return demoBriefQuote(find(documentId).keyword);
    },
    async buildBrief(documentId, request?: BriefRequest, signal?: AbortSignal) {
      await pause(signal);
      const doc = find(documentId);
      const keyword = request?.keyword?.trim() || doc.keyword;
      guardAi(keyword);
      doc.brief = adaptBriefTo(keyword);
      doc.updatedAt = now();
      return structuredClone(doc.brief);
    },

    async quoteArticle(documentId, signal) {
      await pause(signal);
      find(documentId);
      return { ...DEMO_ARTICLE_QUOTE };
    },
    async *generateArticle(documentId, signal) {
      const doc = find(documentId);
      guardAi(doc.keyword);
      yield* streamText(buildDemoArticleHtml(doc.keyword, doc.brief), signal);
    },
    async *runSelectionCommand(documentId, request, signal) {
      const doc = find(documentId);
      guardAi(doc.keyword);
      yield* streamText(buildDemoCommandText(request.command, request.selection, request.question), signal);
    },

    async proposeTitles(documentId, request, signal) {
      await pause(signal);
      const doc = find(documentId);
      guardAi(request.keyword || doc.keyword);
      const k = request.keyword.trim() || doc.keyword;
      return toTitleDescriptionProposals({
        titles: [
          `${k} : le guide complet pour bien démarrer`,
          `Réaliser un ${k} efficace en 7 étapes simples`,
          `${k} : méthode, outils et erreurs à éviter pour améliorer durablement le référencement de votre site`,
        ],
        descriptions: [
          `Découvrez comment mener un ${k} pas à pas : points à contrôler, outils utiles et priorités pour gagner en visibilité sur Google.`,
          `${k} : notre méthode en 7 étapes, les erreurs fréquentes et un plan d'action concret pour votre site.`,
          `Tout savoir sur le ${k}.`,
        ],
      });
    },
    async optimizePage(request, signal): Promise<PageOptimizationResult> {
      await pause(signal);
      const keyword = request.keyword?.trim() || "référencement naturel";
      guardAi(keyword);
      const stamp = now();
      const document: WritingDocumentDto = {
        id: `demo-doc-${nextDocument++}`,
        siteId: DEMO_SITE_ID,
        siteDomain: DEMO_SITE_DOMAIN,
        keyword,
        locationCode: 2250,
        languageCode: "fr",
        title: `Page optimisée : ${keyword}`,
        type: "OPTIMIZED_PAGE",
        status: "DRAFT",
        brief: adaptBriefTo(keyword),
        content: OPTIMIZED_PAGE_HTML,
        sourceUrl: request.url.trim(),
        author: DEMO_AUTHOR,
        createdAt: stamp,
        updatedAt: stamp,
      };
      documents.push(document);
      const suggestions = toPageSuggestions({
        suggestions: [
          {
            kind: "title",
            target: "Notre agence | Atelier Numérique",
            proposal: `${keyword.charAt(0).toUpperCase()}${keyword.slice(1)} pour PME : audit et accompagnement`,
            reason: "Le titre actuel ne contient pas le mot-clé cible et ne dit pas ce que vous proposez.",
          },
          {
            kind: "description",
            target: "Découvrez nos services.",
            proposal: `Améliorez votre visibilité sur Google grâce à un accompagnement en ${keyword} : audit, plan d'action et suivi mensuel.`,
            reason: "La description est trop courte et n'incite pas au clic.",
          },
          {
            kind: "heading",
            target: "Nos services",
            proposal: `Notre méthode de ${keyword} en trois étapes`,
            reason: "L'intertitre est générique : reprenez le mot-clé pour clarifier le sujet de la section.",
          },
          {
            kind: "content",
            target: "Chaque mission commence par un état des lieux.",
            proposal: "Chaque mission commence par un audit SEO complet : exploration technique, analyse du contenu et étude des liens entrants.",
            reason: "Le passage reste vague ; il peut nommer les analyses réalisées et intégrer des termes attendus par les lecteurs.",
          },
          {
            kind: "image_alt",
            target: "<img src=\"equipe.jpg\">",
            proposal: "Équipe d'Atelier Numérique en réunion autour d'un audit de site",
            reason: "L'image n'a pas de texte alternatif.",
          },
          {
            kind: "internal_link",
            target: "page de contact",
            proposal: "Ajoutez un lien vers votre guide de l'audit SEO depuis le paragraphe sur la méthode.",
            reason: "Un lien vers un contenu proche renforce le maillage interne.",
          },
          {
            kind: "keyword",
            target: "Introduction",
            proposal: `Citez « ${keyword} » dans les premières lignes de la page.`,
            reason: "Le mot-clé n'apparaît pas avant le deuxième paragraphe.",
          },
        ],
      });
      return { document: structuredClone(document), suggestions };
    },

    async exportDocument(documentId, format: ExportFormat): Promise<WritingExportFile> {
      await pause();
      const doc = find(documentId);
      if (format === "docx") {
        throw new ApiError(501, "L'export Word n'est pas disponible avec les données de démonstration.");
      }
      const title = escapeHtml(doc.title.trim() || doc.keyword);
      const body = doc.content.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "");
      const html = `<!doctype html>\n<html lang="${escapeHtml(doc.languageCode)}">\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n</head>\n<body>\n<h1>${title}</h1>\n${body}\n</body>\n</html>\n`;
      const slug = topicIdFromLabel(doc.title.trim() || doc.keyword, 0) || "document";
      return { blob: new Blob([html], { type: "text/html;charset=utf-8" }), fileName: `${slug}.html` };
    },

    // Liens internes : le vrai moteur de maillage, sur les pages d'un audit de démonstration.
    async getInternalLinks(documentId, request, signal) {
      await pause(signal);
      const doc = find(documentId);
      if (options.noAudit) {
        return { status: "no_audit", auditFinishedAt: null, pageCount: 0, truncated: false, outgoing: [], incoming: [], knownUrls: [], alreadyLinkedUrls: [] };
      }
      const plan = planInternalLinks(DEMO_LINK_PAGES, {
        html: request.html ?? doc.content,
        title: request.title ?? doc.title,
        keyword: doc.keyword,
        sourceUrl: doc.sourceUrl,
        slug: doc.slug ?? null,
        siteDomain: DEMO_SITE_DOMAIN,
      });
      return { status: "ok", auditFinishedAt: DEMO_AUDIT_FINISHED_AT, pageCount: DEMO_LINK_PAGES.length, truncated: false, ...structuredClone(plan) };
    },

    // Originalité : le mode démonstration ne compare à aucune source (note de 100, aucun passage repris).
    async getOriginality(documentId) {
      await pause();
      find(documentId);
      const run = originalityRuns.get(documentId);
      if (!run) return { latest: null, history: [] };
      const stale = run.contentHash !== hashOf(find(documentId).content);
      return {
        latest: { ...structuredClone(run), stale },
        history: [{ id: run.id, createdAt: run.createdAt, score: run.report.score, level: run.report.level, stale }],
      };
    },
    async quoteOriginality(documentId, opts) {
      await pause();
      find(documentId);
      if (opts?.withParaphrase) return { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.002 + DEMO_PARAPHRASE_COST_USD, siteDocuments: 0, aiCostUsd: DEMO_PARAPHRASE_COST_USD };
      return { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.002, siteDocuments: 0 };
    },
    async runOriginality(documentId, request) {
      await pause();
      const doc = find(documentId);
      const needed = 0.002 + (request.withParaphrase ? DEMO_PARAPHRASE_COST_USD : 0);
      if (request.maxCostUsd < needed) throw new ApiError(409, "Le coût de l'analyse a changé : relisez le devis avant de relancer.");
      const wordCount = countWordsInHtml(doc.content);
      const run: OriginalityRun = {
        id: `demo-orig-${nextOriginality++}`,
        documentId,
        createdAt: now(),
        contentHash: hashOf(doc.content),
        costUsd: 0,
        fromCache: true,
        stale: false,
        report: { score: 100, level: "good", wordCount, copiedWordCount: 0, sources: [], sourcesCompared: 0, passages: [], repeats: [], failures: [] },
      };
      if (request.withParaphrase) {
        run.report.paraphrases = [];
        run.report.paraphraseAnalysis = { checked: true, pairsJudged: 0, costUsd: 0, message: "Mode démonstration : aucune reformulation n'est recherchée." };
      }
      originalityRuns.set(documentId, run);
      return structuredClone(run);
    },

    // Réécriture anti-reprise : le relevé de démonstration n'a aucun passage repris, donc rien à réécrire (le contrat est respecté).
    async quoteRewrite(documentId, input): Promise<RewriteQuoteView> {
      await pause();
      const { indexes } = checkRewriteInput(documentId, input);
      return { passages: indexes.length, estimatedCostUsd: DEMO_REWRITE_COST_PER_PASSAGE_USD * indexes.length };
    },
    async runRewrite(documentId, input): Promise<RewriteResult> {
      await pause();
      const { doc, run, indexes } = checkRewriteInput(documentId, input);
      const estimate = DEMO_REWRITE_COST_PER_PASSAGE_USD * indexes.length;
      if (input.maxCostUsd < estimate) throw new ApiError(409, "Le coût de la réécriture a changé : relisez le devis avant de relancer.");
      const text = htmlToText(doc.content);
      const proposals: RewriteProposal[] = indexes.map((passageIndex) => {
        const passage = run.report.passages[passageIndex];
        const original = text.slice(passage.start, passage.end);
        return { passageIndex, start: passage.start, end: passage.end, original, rewritten: original, stillCopied: false, note: "Mode démonstration : le texte est inchangé." };
      });
      return { proposals, costUsd: 0 };
    },
  };
}
