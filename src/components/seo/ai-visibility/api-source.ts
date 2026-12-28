/**
 * Client d'API de la « Visibilité IA » : routes `/api/seo/{siteId}/visibilite-ia/**`.
 * `fetch` est injectable (tests). Erreurs : corps JSON `{ error, code? }` → `VisibilityApiError`.
 */
import type {
  BatchPromptItem,
  ImportPromptsResult,
  PromptSuggestionsDto,
  StartRunBody,
  VisibilityOverviewDto,
  VisibilityPromptDto,
  VisibilityQuoteDto,
  VisibilityResultDetailDto,
  VisibilityRunDto,
} from "@/lib/seo/ai-visibility/api-types";
import { messageNature } from "@/components/seo/writing/message-nature";
import { masked, plainMessage, statusMessage } from "./masked-message";

export class VisibilityApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "VisibilityApiError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface VisibilityApi {
  overview(): Promise<VisibilityOverviewDto>;
  quote(): Promise<VisibilityQuoteDto>;
  startRun(body: StartRunBody): Promise<{ run: VisibilityRunDto }>;
  runStatus(runId: string): Promise<{ run: VisibilityRunDto }>;
  /** Annule un relevé en cours (il pourra être repris). */
  cancelRun(runId: string): Promise<{ run: VisibilityRunDto }>;
  addPrompt(text: string, persona?: string | null): Promise<{ prompt: VisibilityPromptDto }>;
  /** `persona: null` retire le profil de l'internaute. */
  updatePrompt(id: string, patch: { text?: string; active?: boolean; persona?: string | null }): Promise<{ prompt: VisibilityPromptDto }>;
  deletePrompt(id: string): Promise<void>;
  importKeywords(): Promise<ImportPromptsResult>;
  /** Propositions d'invites : rien n'est enregistré. */
  suggestPrompts(): Promise<PromptSuggestionsDto>;
  /** Ajoute en une fois les propositions cochées. */
  addPrompts(items: BatchPromptItem[]): Promise<ImportPromptsResult>;
  resultDetail(resultId: string): Promise<VisibilityResultDetailDto>;
  /** Adresse du téléchargement CSV (le navigateur télécharge lui-même). */
  exportUrl(runId?: string): string;
}

export function visibilityBasePath(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/visibilite-ia`;
}

async function readError(res: Response): Promise<VisibilityApiError> {
  let message = `Erreur ${res.status}`;
  let code: string | undefined;
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    if (typeof body.error === "string" && body.error) message = body.error;
    if (typeof body.code === "string" && body.code) code = body.code;
  } catch {
    /* réponse non JSON */
  }
  return new VisibilityApiError(res.status, message, code);
}

export function createVisibilityApi(siteId: string, fetchImpl: FetchLike = (input, init) => fetch(input, init)): VisibilityApi {
  const base = visibilityBasePath(siteId);

  async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method: init?.method ?? "GET",
        cache: "no-store",
        headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch {
      throw new VisibilityApiError(0, "Connexion impossible. Vérifiez votre réseau puis réessayez.", "network");
    }
    if (!res.ok) throw await readError(res);
    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch {
      throw new VisibilityApiError(res.status, "Réponse du serveur illisible.", "bad_response");
    }
  }

  const id = encodeURIComponent;
  return {
    overview: () => call<VisibilityOverviewDto>(""),
    quote: () => call<VisibilityQuoteDto>("/devis"),
    startRun: (body) => call<{ run: VisibilityRunDto }>("/releves", { method: "POST", body }),
    runStatus: (runId) => call<{ run: VisibilityRunDto }>(`/releves/${id(runId)}`),
    cancelRun: (runId) => call<{ run: VisibilityRunDto }>(`/releves/${id(runId)}/annuler`, { method: "POST", body: {} }),
    addPrompt: (text, persona) => call<{ prompt: VisibilityPromptDto }>("/invites", { method: "POST", body: persona ? { text, persona } : { text } }),
    updatePrompt: (promptId, patch) => call<{ prompt: VisibilityPromptDto }>(`/invites/${id(promptId)}`, { method: "PATCH", body: patch }),
    deletePrompt: async (promptId) => {
      await call<void>(`/invites/${id(promptId)}`, { method: "DELETE" });
    },
    importKeywords: () => call<ImportPromptsResult>("/invites/import", { method: "POST", body: {} }),
    suggestPrompts: () => call<PromptSuggestionsDto>("/invites/generer", { method: "POST", body: {} }),
    addPrompts: (items) => call<ImportPromptsResult>("/invites/lot", { method: "POST", body: { prompts: items } }),
    resultDetail: (resultId) => call<VisibilityResultDetailDto>(`/reponses/${id(resultId)}`),
    exportUrl: (runId) => `${base}/export${runId ? `?releve=${id(runId)}` : ""}`,
  };
}

/* --------------------------- Reconnaissance des erreurs --------------------------- */

const isApiError = (e: unknown): e is VisibilityApiError => e instanceof VisibilityApiError;

export const isCapReached = (e: unknown): boolean => isApiError(e) && (e.status === 402 || e.code === "cap_reached");
export const isNotConfigured = (e: unknown): boolean => isApiError(e) && (e.status === 503 || e.code === "not_configured");
export const isCostChanged = (e: unknown): boolean => isApiError(e) && e.status === 409 && e.code === "cost_changed";
export const isSiteArchived = (e: unknown): boolean => isApiError(e) && e.status === 409 && e.code === "site_archived";
export const isRunNotRunning = (e: unknown): boolean => isApiError(e) && e.status === 409 && e.code === "run_not_running";
export const isRunRunning = (e: unknown): boolean => isApiError(e) && e.status === 409 && e.code === "run_running";

/** Message français à afficher pour une erreur (jamais de détail technique brut). */
export function describeVisibilityError(e: unknown): string {
  const nature = isApiError(e) ? messageNature(e.message) : "unknown";
  // Un 402 est aussi le crédit épuisé chez le fournisseur : relever le plafond n'y changerait rien.
  if (isApiError(e) && isCapReached(e) && nature !== "credit") return "Le plafond mensuel d'IA est atteint. Vous pouvez l'ajuster dans Paramètres › IA.";
  // Un 503 sans code ni explication vient d'un intermédiaire : il ne dit pas que l'IA n'est pas configurée.
  if (isApiError(e) && isNotConfigured(e) && (e.code === "not_configured" || nature === "config")) return masked(e, "L'IA n'est pas configurée sur cette application : demandez à la personne qui l'a installée de l'activer.");
  if (isCostChanged(e)) return "Le coût estimé a changé. Relisez le devis puis confirmez à nouveau.";
  if (isSiteArchived(e)) return "Ce site est archivé : cette action n'est plus possible.";
  if (isRunNotRunning(e)) return "Ce relevé n'est plus en cours : il ne peut pas être annulé.";
  if (isRunRunning(e)) return "Un relevé est déjà en cours pour ce site.";
  if (isApiError(e)) {
    if (!/^Erreur \d{3}$/.test(e.message)) return plainMessage(e.message) ?? "";
    return masked(e, statusMessage(e.status, "Le serveur a rencontré une panne passagère. Réessayez dans un instant."));
  }
  return masked(e, "Une erreur inattendue est survenue. Réessayez dans un instant.");
}
