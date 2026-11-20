/**
 * Données SIMULÉES de la « Visibilité IA » : pour les tests des écrans et la démonstration, JAMAIS en production.
 * Tout est calculé avec les vraies fonctions pures de `src/lib/seo/ai-visibility` (analyse, scores, devis) pour rester cohérent.
 */
import { analyzeAnswer } from "@/lib/seo/ai-visibility/analyze";
import type {
  ImportPromptsResult,
  VisibilityHistoryPoint,
  VisibilityMatrixRow,
  VisibilityOverviewDto,
  VisibilityPromptDto,
  VisibilityQuoteDto,
  VisibilityResultDetailDto,
  VisibilityResultDto,
  VisibilityRunDto,
} from "@/lib/seo/ai-visibility/api-types";
import { modelLabel } from "@/lib/seo/ai-visibility/models";
import { buildQuote, checkQuote } from "@/lib/seo/ai-visibility/quote";
import { buildMatrix, computeTrend, scoreByModel, shareOfVoice, summarize } from "@/lib/seo/ai-visibility/scores";
import { MAX_PROMPTS_PER_SITE, type ScoreRow } from "@/lib/seo/ai-visibility/types";
import type { VisibilityApi } from "./api-source";

export const DEMO_SITE_DOMAIN = "exemple-conseil.ci";
const COMPETITORS = ["concurrent-a.com", "concurrent-b.ci"];
// Cette matrice historique simulée contient trois colonnes fixes. Elle ne doit
// pas changer lorsque les modèles disponibles pour de nouveaux relevés évoluent.
const MODELS = [
  "perplexity/sonar",
  "openai/gpt-4o-mini-search-preview",
  "google/gemini-2.5-flash:online",
];

const PROMPT_TEXTS = [
  "Quelle agence SEO choisir à Abidjan ?",
  "Comment améliorer le référencement d'un site d'entreprise en Côte d'Ivoire ?",
  "Quels sont les meilleurs cabinets de conseil en gestion à Abidjan ?",
  "Quelles sont les meilleures options pour : audit SEO d'un site ?",
  "Quel prix pour un audit de site web en Afrique de l'Ouest ?",
  "Comment trouver un consultant en transformation digitale fiable ?",
  "Quels cabinets accompagnent les PME ivoiriennes dans leur croissance ?",
  "Qui peut m'aider à rédiger un plan d'affaires à Abidjan ?",
];

/** Résultats par invite × modèle. S : source ; T : texte ; B : les deux ; N : non cité ; F : échec. Invite 7 : en attente, 8 : inactive. */
const CURRENT_GRID = ["SBN", "NNT", "SFN", "BSS", "NNN", "TNS"];
const PREVIOUS_GRID = ["NBN", "NNN", "SNN", "BNS", "NNN", "NNS"];
const HISTORY_EARLIER: [string, number][] = [
  ["2026-09-15T08:00:00.000Z", 17],
  ["2026-09-29T08:00:00.000Z", 22],
  ["2026-10-06T08:00:00.000Z", 25],
];
const PREVIOUS_DATE = "2026-10-13T08:00:00.000Z";
const CURRENT_DATE = "2026-10-20T08:00:00.000Z";

const promptId = (i: number) => `p${i + 1}`;

export function demoPrompts(): VisibilityPromptDto[] {
  return PROMPT_TEXTS.map((text, i) => ({
    id: promptId(i),
    text,
    active: i !== 7,
    origin: i === 3 || i === 4 ? "keyword" : "manual",
    createdAt: `2026-09-${String(10 + i).padStart(2, "0")}T09:00:00.000Z`,
  }));
}

function buildAnswer(promptIndex: number, modelIndex: number, code: string) {
  const site = DEMO_SITE_DOMAIN;
  const inSource = code === "S" || code === "B";
  const inText = code === "T" || code === "B";
  const competitorA = (promptIndex + modelIndex) % 2 === 0;
  const competitorB = (promptIndex + modelIndex) % 3 === 0;
  const text = [
    `Pour la question « ${PROMPT_TEXTS[promptIndex]} », plusieurs acteurs ressortent des recherches.`,
    inText ? `Le site ${site} est souvent cité pour son accompagnement local et ses études de cas.` : "Les avis convergent vers des acteurs établis et des guides pratiques.",
    competitorB ? "Le site concurrent-b.ci propose aussi une offre comparable." : "",
    "Comparez les références clients, les tarifs et les délais avant de choisir. Cette réponse est un résumé et peut être incomplète.",
  ]
    .filter(Boolean)
    .join("\n");
  const citations = [
    { url: "https://fr.wikipedia.org/wiki/Optimisation_pour_les_moteurs_de_recherche", title: "Optimisation pour les moteurs de recherche" },
    ...(competitorA ? [{ url: "https://www.concurrent-a.com/services/seo", title: "Services SEO - Concurrent A" }] : []),
    { url: "https://blog.exemple-media.fr/guide-referencement", title: "Guide du référencement" },
  ];
  if (inSource) citations.splice((promptIndex + modelIndex) % 3, 0, { url: `https://www.${site}/blog/guide-${promptIndex + 1}`, title: "Guide pratique" });
  return analyzeAnswer({ text, citations, siteDomain: site, competitors: COMPETITORS.map((domain) => ({ domain })) });
}

interface Built {
  results: VisibilityResultDto[];
  rows: ScoreRow[];
}

function buildRun(runId: string, grid: string[]): Built {
  const results: VisibilityResultDto[] = [];
  const rows: ScoreRow[] = [];
  grid.forEach((line, p) => {
    [...line].forEach((code, m) => {
      const model = MODELS[m]!;
      const id = `${runId}-${promptId(p)}-m${m + 1}`;
      if (code === "F") {
        results.push({
          id, runId, promptId: promptId(p), promptText: PROMPT_TEXTS[p]!, model, state: "FAILED",
          error: "Le modèle n'a pas répondu à temps.", cited: false, kind: "none", sourceRank: null, excerpt: "", sources: [], competitors: [],
        });
        rows.push({ promptId: promptId(p), model, cited: false, kind: "none", sourceRank: null, competitors: [], failed: true });
        return;
      }
      const a = buildAnswer(p, m, code);
      results.push({
        id, runId, promptId: promptId(p), promptText: PROMPT_TEXTS[p]!, model, state: "OK", error: null,
        cited: a.site.cited, kind: a.site.kind, sourceRank: a.site.sourceRank, excerpt: a.excerpt, sources: a.sources, competitors: a.competitors,
      });
      rows.push({ promptId: promptId(p), model, cited: a.site.cited, kind: a.site.kind, sourceRank: a.site.sourceRank, competitors: a.competitors });
    });
  });
  return { results, rows };
}

const current = () => buildRun("run-2", CURRENT_GRID);
const previous = () => buildRun("run-1", PREVIOUS_GRID);

function makeRun(id: string, date: string, built: Built, totalPairs: number): VisibilityRunDto {
  const failed = built.rows.filter((r) => r.failed).length;
  const estimated = 6 * (0.015 + 0.04 + 0.03);
  return {
    id, date, state: "DONE", models: MODELS, total: totalPairs, succeeded: built.rows.length - failed, failed,
    estimatedCostUsd: Math.round(estimated * 100) / 100, costUsd: Math.round(estimated * 0.94 * 100) / 100, message: null, resumable: false,
    resumeEstimateUsd: null, cancellable: false,
  };
}

/** Un relevé en cours (7 réponses sur 12) ou interrompu, pour les tests de progression et de reprise. */
export function demoActiveRun(state: "RUNNING" | "STOPPED" = "RUNNING"): VisibilityRunDto {
  return {
    id: "run-3", date: "2026-10-24T08:00:00.000Z", state, models: MODELS, total: 12, succeeded: 7, failed: 0,
    estimatedCostUsd: 0.34, costUsd: 0.2, message: state === "STOPPED" ? "Le relevé a été interrompu : le plafond d'IA est atteint." : null,
    resumable: state === "STOPPED", resumeEstimateUsd: 0.14, cancellable: state === "RUNNING",
  };
}

export function demoOverview(overrides: Partial<VisibilityOverviewDto> = {}): VisibilityOverviewDto {
  const cur = current();
  const prev = previous();
  const run = makeRun("run-2", CURRENT_DATE, cur, CURRENT_GRID.length * MODELS.length);
  const previousRun = makeRun("run-1", PREVIOUS_DATE, prev, PREVIOUS_GRID.length * MODELS.length);
  const prompts = demoPrompts();
  const overall = summarize(cur.rows);
  const previousOverall = summarize(prev.rows);

  const cells = buildMatrix({ promptIds: prompts.map((p) => p.id), models: MODELS, rows: cur.rows });
  const resultByPair = new Map(cur.results.map((r) => [`${r.promptId}|${r.model}`, r.id] as const));
  const matrix: VisibilityMatrixRow[] = prompts.map((p, i) => ({
    promptId: p.id,
    promptText: p.text,
    active: p.active,
    cells: cells[i]!.map((c) => ({ model: c.model, state: c.state, kind: c.kind, sourceRank: c.sourceRank, resultId: resultByPair.get(`${p.id}|${c.model}`) ?? null })),
  }));

  const history: VisibilityHistoryPoint[] = [
    ...HISTORY_EARLIER.map(([date, percent], i) => ({ runId: `run-h${i + 1}`, date, percent })),
    { runId: "run-1", date: PREVIOUS_DATE, percent: previousOverall.percent },
    { runId: "run-2", date: CURRENT_DATE, percent: overall.percent },
  ];

  return {
    site: { id: "demo-site", domain: DEMO_SITE_DOMAIN, archived: false },
    ai: { configured: true, message: null },
    models: MODELS.map((id) => ({ id, label: modelLabel(id) })),
    prompts,
    maxPrompts: MAX_PROMPTS_PER_SITE,
    run,
    previousRun,
    activeRun: null,
    overall,
    byModel: scoreByModel(cur.rows, MODELS),
    trend: computeTrend(overall.percent, previousOverall.percent),
    history,
    matrix,
    shareOfVoice: shareOfVoice(cur.rows, DEMO_SITE_DOMAIN, COMPETITORS),
    competitors: [...COMPETITORS],
    ...overrides,
  };
}

/** Devis du relevé de démonstration (sept invites actives × trois modèles). */
export function demoQuote(remainingUsd: number | null = 4.2, configured = true): VisibilityQuoteDto {
  const quote = buildQuote({ prompts: 7, models: MODELS, remainingUsd });
  const block = checkQuote({ quote, configured });
  return { quote, block: block ? { code: block.code, message: block.message } : null };
}

export function demoResultDetail(resultId: string): VisibilityResultDetailDto | null {
  const result = [...current().results, ...previous().results].find((r) => r.id === resultId);
  if (!result) return null;
  return { result, runDate: result.runId === "run-2" ? CURRENT_DATE : PREVIOUS_DATE };
}

/** Interface d'API entièrement en mémoire (aucun réseau) : pour les démonstrations et les tests d'écran. */
export function createDemoVisibilityApi(): VisibilityApi {
  let prompts = demoPrompts();
  const notFound = () => Promise.reject(new Error("Introuvable"));
  return {
    overview: async () => demoOverview({ prompts }),
    quote: async () => demoQuote(),
    startRun: async () => ({ run: demoActiveRun("RUNNING") }),
    cancelRun: async () => ({ run: { ...demoActiveRun("STOPPED"), message: "Relevé annulé." } }),
    runStatus: async () => ({ run: { ...demoActiveRun("RUNNING"), state: "DONE" as const, succeeded: 12 } }),
    addPrompt: async (text) => {
      const prompt: VisibilityPromptDto = { id: `p${prompts.length + 1}`, text, active: true, origin: "manual", createdAt: CURRENT_DATE };
      prompts = [...prompts, prompt];
      return { prompt };
    },
    updatePrompt: async (id, patch) => {
      const found = prompts.find((p) => p.id === id);
      if (!found) return notFound();
      const prompt = { ...found, ...patch };
      prompts = prompts.map((p) => (p.id === id ? prompt : p));
      return { prompt };
    },
    deletePrompt: async (id) => {
      prompts = prompts.filter((p) => p.id !== id);
    },
    importKeywords: async (): Promise<ImportPromptsResult> => ({ added: 0, skippedDuplicates: 0, skippedNoRoom: 0, prompts }),
    resultDetail: async (id) => demoResultDetail(id) ?? notFound(),
    exportUrl: (runId) => `/api/seo/demo-site/visibilite-ia/export${runId ? `?releve=${runId}` : ""}`,
  };
}
