/**
 * Démonstration de l'onglet « Idées » : données déterministes (dates dérivées de `now`), gardées en mémoire par instance.
 * Aucun appel réseau.
 */
import { ApiError } from "@/lib/api-client";
import {
  absolutePageUrl,
  taskFromIdea,
  type IdeaPriority,
  type IdeaRationale,
  type IdeaSource,
  type IdeaStatus,
  type IdeaType,
  type SeoIdeaDto,
  type SeoTaskDto,
} from "@/lib/seo/actions/types";
import { auditPriorityBasis } from "@/lib/seo/actions/audit-priority-basis";
import { computeOpportunity } from "@/lib/seo/actions/opportunity";
import type { ActionsDemoOptions, IdeasApi, IdeasFilter, IdeasListResult } from "./api-types";

const SITE_ID = "demo-site";
/** Domaine fictif du site de démonstration : sert à construire l'adresse absolue des pages. */
const DEMO_DOMAIN = "exemple.com";
const HOUR = 3_600_000;

interface Seed {
  type: IdeaType;
  source: IdeaSource;
  priority: IdeaPriority;
  status?: IdeaStatus;
  page: string | null;
  keyword: string | null;
  title: string;
  rationale: IdeaRationale;
  /** Règle de calcul du score d'opportunité ; sans règle, l'idée reste « Score non calculé ». */
  rule?: string;
  /** Ancienneté de l'idée, en heures. */
  hoursAgo: number;
}

const SEEDS: readonly Seed[] = [
  {
    type: "strategy", source: "gsc", priority: "high", page: "/services/referencement", keyword: "agence seo montréal", hoursAgo: 5,
    title: "Viser la première page sur « agence seo montréal »",
    rule: "striking-distance",
    rationale: { position_moyenne: 8.4, impressions: 1250, clics: 14, ctr_pct: 1.1, ctr_attendu_pct: 2.5 },
  },
  {
    type: "content", source: "gsc", priority: "high", page: "/blog/audit-seo", keyword: null, hoursAgo: 9,
    title: "Réécrire le titre et la description de l'article sur l'audit SEO",
    rule: "low-ctr",
    rationale: { position_moyenne: 4.2, impressions: 3400, ctr_pct: 1.1, ctr_attendu_pct: 7 },
  },
  {
    type: "semantic", source: "writing", priority: "medium", page: "/services/referencement-local", keyword: "seo local", hoursAgo: 20,
    title: "Couvrir les sujets manquants de la page sur le référencement local",
    rule: "missing-topics",
    rationale: { note_contenu: 38, sujets_manquants: 5, nombre_mots: 640 },
  },
  {
    type: "technical", source: "audit", priority: "high", page: null, keyword: null, hoursAgo: 26,
    title: "Ajouter les balises canoniques manquantes",
    rule: "audit-issue",
    rationale: { pages: 12, gravite: "ERROR" },
  },
  {
    type: "ux", source: "ga4", priority: "medium", page: "/tarifs", keyword: null, hoursAgo: 31,
    title: "Améliorer l'engagement de la page des tarifs",
    rule: "low-engagement",
    rationale: { sessions: 2140, taux_conversion_page_pct: 0.8, taux_conversion_site_pct: 2.4 },
  },
  {
    type: "serp_features", source: "serp", priority: "medium", page: "/glossaire/netlinking", keyword: "qu'est-ce que le netlinking", hoursAgo: 40,
    title: "Se positionner sur les questions associées du netlinking",
    rationale: { position_moyenne: 6.1, element: "Extrait optimisé, Autres questions posées" },
  },
  {
    type: "links", source: "audit", priority: "low", page: null, keyword: null, hoursAgo: 52,
    title: "Réparer les liens internes cassés",
    rule: "broken-internal-links",
    rationale: { pages: 7, gravite: "WARNING" },
  },
  {
    type: "links", source: "ranks", priority: "medium", page: "/guides/donnees-structurees", keyword: "données structurées", hoursAgo: 60,
    title: "Gagner des liens entrants vers le guide des données structurées",
    rationale: { position_moyenne: 11.8, impressions: 980, liens_entrants: 3 },
  },
  {
    type: "strategy", source: "ranks", priority: "low", page: "/services/consultant", keyword: "consultant seo", hoursAgo: 70,
    title: "Récupérer la baisse de position sur « consultant seo »",
    rule: "striking-distance",
    rationale: { position_moyenne: 12.3, impressions: 760, clics: 9 },
  },
  {
    type: "content", source: "writing", priority: "low", page: "/blog/seo-2024", keyword: null, hoursAgo: 80,
    title: "Mettre à jour l'article de tendances SEO",
    rule: "low-content-score",
    rationale: { note_contenu: 52, nombre_mots: 1100, impressions: 560 },
  },
  {
    type: "technical", source: "ga4", priority: "medium", page: "/contact", keyword: null, hoursAgo: 96,
    title: "Accélérer le chargement mobile de la page de contact",
    rationale: { sessions: 870, part_sessions_site_pct: 6.5, gravite: "WARNING" },
  },
  {
    type: "ux", source: "audit", priority: "high", page: null, keyword: null, hoursAgo: 110,
    title: "Agrandir les boutons trop petits sur téléphone",
    rule: "audit-issue",
    rationale: { pages: 9, gravite: "ERROR" },
  },
  {
    type: "semantic", source: "gsc", priority: "low", page: "/outils/audit-gratuit", keyword: "audit seo gratuit", hoursAgo: 130,
    title: "Ajouter des variantes sémantiques autour de « audit seo gratuit »",
    rationale: { position_moyenne: 14.6, impressions: 2100, mots_cles: 18 },
  },
  {
    type: "serp_features", source: "gsc", priority: "high", page: "/blog/seo-technique", keyword: "seo technique", hoursAgo: 150,
    title: "Viser l'extrait optimisé sur « seo technique »",
    rationale: { position_moyenne: 3.2, impressions: 4800, element: "Extrait optimisé" },
  },
  {
    type: "content", source: "ga4", priority: "medium", status: "TASKED", page: null, keyword: "seo e-commerce", hoursAgo: 200,
    title: "Créer une page dédiée au SEO pour le commerce en ligne",
    rationale: { sessions: 430, taux_conversion_page_pct: 1.9, impressions: 1900 },
  },
  {
    type: "links", source: "serp", priority: "low", status: "DISMISSED", page: null, keyword: "annuaire entreprises", hoursAgo: 240,
    title: "Obtenir des liens depuis les annuaires locaux",
    rationale: { liens_entrants: 2, position_moyenne: 18.9 },
  },
  {
    type: "technical", source: "ranks", priority: "medium", status: "DISMISSED", page: "/blog", keyword: null, hoursAgo: 280,
    title: "Regrouper les pages de catégories sans trafic",
    rationale: { pages: 14, sessions: 36 },
  },
  {
    type: "content", source: "writing", priority: "high", page: "/services/referencement-local", keyword: "seo local montréal", hoursAgo: 8,
    title: "Optimiser la page /services/referencement-local pour « seo local montréal »",
    rule: "tracked-keyword-without-document",
    rationale: { mot_cle: "seo local montréal", page_cible: "/services/referencement-local", volume_mensuel: 1300, position_actuelle: 21 },
  },
  {
    type: "content", source: "writing", priority: "medium", page: null, keyword: "formation seo en ligne", hoursAgo: 12,
    title: "Créer un contenu pour « formation seo en ligne »",
    rule: "tracked-keyword-without-document",
    rationale: { mot_cle: "formation seo en ligne", page_cible: "à créer", volume_mensuel: 900, position_actuelle: null },
  },
];

/** Idée ajoutée à la première actualisation, pour que l'effet soit visible. */
const FRESH_SEED: Seed = {
  type: "content", source: "gsc", priority: "high", page: "/blog/seo-local", keyword: "seo local gratuit", hoursAgo: 0,
  title: "Répondre à la demande croissante sur « seo local gratuit »",
    rule: "low-ctr",
  rationale: { position_moyenne: 9.7, impressions: 1680, ctr_pct: 0.9, ctr_attendu_pct: 1.8 },
};

const PRIORITY_RANK: Record<IdeaPriority, number> = { high: 0, medium: 1, low: 2 };

/** Score décroissant (sans score en dernier), puis priorité, ancienneté et identifiant. */
function compareDemo(a: SeoIdeaDto, b: SeoIdeaDto): number {
  if (a.opportunityScore !== b.opportunityScore) {
    if (a.opportunityScore === null) return 1;
    if (b.opportunityScore === null) return -1;
    return b.opportunityScore - a.opportunityScore;
  }
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

export function createDemoIdeasApi(options: ActionsDemoOptions = {}): IdeasApi {
  const now = options.now ?? new Date();
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * HOUR).toISOString();
  const make = (seed: Seed, n: number): SeoIdeaDto => {
    const opportunity = seed.rule ? computeOpportunity({ rule: seed.rule, page: seed.page, rationale: seed.rationale }) : null;
    return {
    id: `demo-idea-${String(n).padStart(2, "0")}`,
    siteId: SITE_ID,
    type: seed.type,
    source: seed.source,
    page: seed.page,
    keyword: seed.keyword,
    title: seed.title,
    rationale: { ...seed.rationale },
    priority: seed.priority,
    status: seed.status ?? "NEW",
    createdAt: at(seed.hoursAgo),
    updatedAt: at(seed.hoursAgo),
    lastSeenAt: at(seed.hoursAgo),
    opportunityScore: opportunity?.score ?? null,
    opportunity,
    rule: seed.rule ?? null,
    auditPriorityBasis: auditPriorityBasis(seed.rule, seed.rule ? `idea:demo:${seed.rule}:x` : null, seed.rationale),
    pageUrl: absolutePageUrl(seed.page, DEMO_DOMAIN),
    };
  };

  const ideas: SeoIdeaDto[] = SEEDS.map((s, i) => make(s, i + 1));
  let refreshedAt: string | null = at(48);
  let refreshes = 0;
  let taskCount = 0;

  const find = (id: string): SeoIdeaDto => {
    const idea = ideas.find((i) => i.id === id);
    if (!idea) throw new ApiError(404, "Idée introuvable.");
    return idea;
  };

  const list = (filter: IdeasFilter = {}): IdeasListResult => {
    const rows = ideas
      .filter((i) => (!filter.type || i.type === filter.type) && (!filter.priority || i.priority === filter.priority) && (!filter.status || i.status === filter.status))
      .sort(compareDemo)
      .map((i) => ({ ...i, rationale: { ...i.rationale } }));
    return { ideas: rows, refreshedAt };
  };

  return {
    async listIdeas(filter) {
      return list(filter);
    },
    async refreshIdeas(filter) {
      refreshes += 1;
      if (refreshes === 1) ideas.push(make(FRESH_SEED, SEEDS.length + 1));
      refreshedAt = now.toISOString();
      for (const i of ideas) i.lastSeenAt = refreshedAt;
      return list(filter);
    },
    async setIdeaStatus(ideaId, status) {
      const idea = find(ideaId);
      if (idea.status === "TASKED") throw new ApiError(409, "Cette idée est déjà transformée en tâche.");
      idea.status = status;
      idea.updatedAt = now.toISOString();
      return { ...idea, rationale: { ...idea.rationale } };
    },
    async ideaToTask(ideaId, opts) {
      const idea = find(ideaId);
      if (idea.status === "TASKED") throw new ApiError(409, "Cette idée est déjà transformée en tâche.");
      const input = taskFromIdea(idea, opts);
      let task: SeoTaskDto;
      if (options.createTask) {
        task = await options.createTask(input);
      } else {
        taskCount += 1;
        const stamp = now.toISOString();
        task = {
          id: `demo-task-from-idea-${taskCount}`,
          siteId: SITE_ID,
          title: input.title,
          description: input.description ?? null,
          type: input.type,
          assignee: input.assignee ?? null,
          dueDate: input.dueDate ?? null,
          priority: input.priority,
          status: input.status,
          completedAt: null,
          sourceKind: input.sourceKind,
          sourceId: input.sourceId ?? null,
          page: input.page ?? null,
          keyword: input.keyword ?? null,
          createdAt: stamp,
          updatedAt: stamp,
        };
      }
      idea.status = "TASKED";
      idea.updatedAt = now.toISOString();
      return { idea: { ...idea, rationale: { ...idea.rationale } }, task };
    },
  };
}
