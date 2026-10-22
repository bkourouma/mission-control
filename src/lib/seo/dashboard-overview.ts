/**
 * Vue d'ensemble d'un site (`/seo/[siteId]`) : logique PURE (mise en forme du résumé de l'agent, choix du dernier rapport,
 * états des blocs, liens) puis une lecture serveur du dernier rapport (`loadAgentBlock`).
 * La partie pure n'importe ni Prisma ni Node : testée sans base dans dashboard-overview.test.ts.
 */
import type { VisibilityBlock } from "@/lib/seo/dashboard-types";
import type { Ga4State } from "@/lib/seo/traffic-types";

// ── Liens vers les onglets détaillés ─────────────────────────

export interface OverviewLinks {
  searchConsole: string;
  pages: string;
  queries: string;
  trafic: string;
  positions: string;
  agent: string;
  speed: string;
  audit: string;
  settings: string;
}

/** Liens de la vue d'ensemble ; `periodQuery` (sans « ? ») conserve la période choisie vers les onglets qui la lisent. */
export function overviewLinks(siteId: string, periodQuery = ""): OverviewLinks {
  const base = `/seo/${encodeURIComponent(siteId)}`;
  const withParams = (extra: string) => {
    const query = [periodQuery, extra].filter(Boolean).join("&");
    return query ? `?${query}` : "";
  };
  return {
    searchConsole: `${base}/search-console${withParams("")}`,
    // « onglet » : paramètre réel de l'écran Search Console (« requetes » par défaut, « pages »…).
    pages: `${base}/search-console${withParams("onglet=pages")}`,
    queries: `${base}/search-console${withParams("")}`,
    trafic: `${base}/trafic${withParams("")}`,
    positions: `${base}/positions`,
    agent: `${base}/agent`,
    speed: `${base}/audit/vitesse`,
    audit: `${base}/audit`,
    settings: `${base}/parametres`,
  };
}

/**
 * La notice « Aucune donnée sur cette période » n'a de sens que si la lecture a réussi : après un échec de lecture,
 * la bannière d'erreur suffit (elle ne doit pas être doublée d'une fausse « période vide »).
 */
export function showEmptyPeriodNotice(view: string, gscFailed: boolean): boolean {
  return view === "empty-period" && !gscFailed;
}

// ── Résumé du rapport de l'agent ─────────────────────────────

/** Longueur maximale (caractères) de l'extrait affiché sur la carte. */
export const AGENT_EXCERPT_MAX = 320;

/**
 * Texte de la synthèse (Markdown possible) → extrait court en texte brut : titres, gras, code, liens et puces retirés,
 * espaces repliés, coupure à la fin d'une phrase ou d'un mot avec « … ». Vide si rien d'exploitable.
 */
export function summarizeReportText(raw: string | null | undefined, maxChars = AGENT_EXCERPT_MAX): string {
  if (!raw) return "";
  const plain = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxChars) return plain;
  const cut = plain.slice(0, maxChars);
  // Fin de phrase dans la seconde moitié de la coupure : on s'y arrête proprement.
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence >= maxChars / 2) return cut.slice(0, sentence + 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > maxChars / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

/** Synthèse et nombre de recommandations d'un rapport JSON enregistré ; lecture tolérante, jamais d'exception. */
export function readReportSummary(rawReport: string | null | undefined): { summary: string; recommendations: number } {
  const empty = { summary: "", recommendations: 0 };
  if (!rawReport) return empty;
  try {
    const data: unknown = JSON.parse(rawReport);
    if (!data || typeof data !== "object") return empty;
    const report = data as { summary?: unknown; site?: { recommendations?: unknown } | null; pages?: unknown };
    const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    const pageRecs = Array.isArray(report.pages)
      ? report.pages.reduce((n: number, p: unknown) => n + count((p as { recommendations?: unknown } | null)?.recommendations), 0)
      : 0;
    return {
      summary: typeof report.summary === "string" ? report.summary : "",
      recommendations: count(report.site?.recommendations) + pageRecs,
    };
  } catch {
    return empty;
  }
}

// ── Bloc « Agent SEO » ───────────────────────────────────────

/** Une analyse terminée en succès, telle que lue en base (dates déjà en ISO). */
export interface FinishedRunRow {
  id: string;
  createdAt: string;
  finishedAt: string | null;
  /** Dernier message de Claude (repli quand le rapport structuré est absent). */
  summary: string | null;
  /** JSON du rapport structuré. */
  report: string | null;
}

export interface ActiveRunRow {
  id: string;
  status: "QUEUED" | "RUNNING";
  createdAt: string;
}

export type AgentBlock =
  /** Le site n'est pas relié à Umami : aucune analyse ne peut lui être rattachée. */
  | { state: "NO_UMAMI" }
  /** Aucune analyse terminée en succès ; `running` = une analyse est en cours ou en attente. */
  | { state: "NONE"; running: ActiveRunRow | null }
  | {
      state: "OK";
      runId: string;
      /** Date du rapport (fin de l'analyse, ISO). */
      date: string;
      excerpt: string;
      recommendations: number;
      running: ActiveRunRow | null;
    };

/**
 * Choisit le dernier rapport exploitable parmi les analyses réussies (de la plus récente à la plus ancienne) :
 * la première dont la synthèse n'est pas vide, structurée sinon repli sur le dernier message.
 */
export function buildAgentBlock(finished: FinishedRunRow[], active: ActiveRunRow | null): AgentBlock {
  const sorted = [...finished].sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));
  for (const run of sorted) {
    const parsed = readReportSummary(run.report);
    const excerpt = summarizeReportText(parsed.summary) || summarizeReportText(run.summary);
    if (!excerpt) continue;
    return { state: "OK", runId: run.id, date: run.finishedAt ?? run.createdAt, excerpt, recommendations: parsed.recommendations, running: active };
  }
  return { state: "NONE", running: active };
}

// ── États des blocs ──────────────────────────────────────────

export type VisibilityView = "choose-keywords" | "pending-check" | "ready";

/** Quel écran afficher pour le bloc « Positions » ? */
export function visibilityView(block: VisibilityBlock): VisibilityView {
  switch (block.state) {
    case "NO_KEYWORDS":
      return "choose-keywords";
    case "NO_CHECK":
      return "pending-check";
    default:
      return "ready";
  }
}

/** Carte « Sessions organiques » quand GA4 ne fournit pas de chiffre : indice court et besoin éventuel d'ouvrir les paramètres. */
export function ga4EmptyHint(state: Ga4State | null | undefined): { hint: string; needsSettings: boolean } {
  switch (state) {
    case "NOT_CONFIGURED":
      return { hint: "GA4 non relié : à relier dans les paramètres", needsSettings: true };
    case "NO_CREDENTIALS":
      return { hint: "Accès Google à renseigner dans les paramètres", needsSettings: true };
    case "PENDING":
    case "BACKFILLING":
      return { hint: "Première collecte GA4 en cours", needsSettings: false };
    case "FAILED":
    case "RETRYING":
      return { hint: "La collecte GA4 a échoué", needsSettings: false };
    case "OK":
      return { hint: "Aucune donnée GA4 sur la période", needsSettings: false };
    default:
      return { hint: "GA4 n'a pas pu être lu", needsSettings: false };
  }
}

// ── Lecture serveur ──────────────────────────────────────────

/** Nombre d'analyses réussies relues pour trouver une synthèse exploitable. */
const FINISHED_SCAN = 5;

/**
 * Dernier rapport de l'agent SEO d'un site (`ClaudeRun.siteId` = UUID Umami) et analyse en cours.
 * Deux lectures indexées par (siteId, createdAt) ; Prisma n'est chargé qu'ici.
 */
export async function loadAgentBlock(umamiWebsiteId: string | null | undefined): Promise<AgentBlock> {
  const siteId = umamiWebsiteId?.trim();
  if (!siteId) return { state: "NO_UMAMI" };
  const { prisma } = await import("@/lib/db");
  const [finished, active] = await Promise.all([
    prisma.claudeRun.findMany({
      where: { kind: "SEO_AUDIT", siteId, status: "SUCCESS" },
      orderBy: { createdAt: "desc" },
      take: FINISHED_SCAN,
      select: { id: true, createdAt: true, finishedAt: true, summary: true, report: true },
    }),
    prisma.claudeRun.findFirst({
      where: { kind: "SEO_AUDIT", siteId, status: { in: ["QUEUED", "RUNNING"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, createdAt: true },
    }),
  ]);
  return buildAgentBlock(
    finished.map((r) => ({ id: r.id, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, summary: r.summary, report: r.report })),
    active && (active.status === "QUEUED" || active.status === "RUNNING")
      ? { id: active.id, status: active.status, createdAt: active.createdAt.toISOString() }
      : null,
  );
}
