import { shortRepoName } from "@/lib/repos";

/**
 * Runs de Claude : traduction du flux `claude -p --output-format stream-json` en événements lisibles, règles d'état.
 * PUR (aucune dépendance serveur) : utilisable dans le navigateur et testable. Le format du flux n'est pas figé par
 * Anthropic : tout ce qui est inconnu est ignoré, jamais une erreur (un événement perdu vaut mieux qu'un run cassé).
 */

export type RunStatus = "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "STOPPED";
export type RunEventKind = "init" | "prompt" | "text" | "tool_use" | "tool_result" | "result" | "log" | "status";

export interface EventRow {
  kind: RunEventKind;
  tool?: string;
  toolUseId?: string;
  title: string;
  detail?: string;
  isError: boolean;
}

/** Taille maximale du détail d'un événement (message, entrée ou sortie d'un outil). */
export const MAX_DETAIL = 6000;
export const MAX_TITLE = 200;
/** Au-delà, les événements supplémentaires d'un run sont ignorés (protège la base d'une boucle folle). */
export const MAX_EVENTS_PER_RUN = 5000;
/** Un run « en cours » sans nouvelle depuis ce délai est considéré comme abandonné (relais tombé). */
export const STALE_RUN_MS = 3 * 60_000;

const TERMINAL: readonly RunStatus[] = ["SUCCESS", "FAILED", "STOPPED"];
export const isTerminal = (s: RunStatus) => TERMINAL.includes(s);
export const isActive = (s: RunStatus) => !isTerminal(s);

// ── Secrets ───────────────────────────────────────────────────

const SECRET_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, // jetons GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, // clés Anthropic
  /\bsk-[A-Za-z0-9]{32,}\b/g, // clés de type OpenAI
  /\bAKIA[0-9A-Z]{16}\b/g, // clés AWS
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
// « MOT_DE_PASSE=valeur », « apiKey: "valeur" » : le nom de la variable reste visible, la valeur disparaît.
const ASSIGNED_SECRET = /\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)[^\s"']{6,}\3/gi;

/** Masque les secrets courants avant stockage : Claude peut lire un `.env` et le recopier dans sa sortie. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[masqué]");
  return out.replace(ASSIGNED_SECRET, (_m, name: string, sep: string, quote: string) => `${name}${sep}${quote}[masqué]${quote}`);
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const oneLine = (s: string, max = MAX_TITLE) => clip(s.replace(/\s+/g, " ").trim(), max);

/** Chemin absolu du poste de travail du relais → chemin relatif au dépôt (« /work/abra/src/a.ts » → « src/a.ts »). */
export function relativePath(path: string, repo: string): string {
  const marker = `/${shortRepoName(repo)}/`;
  const i = path.indexOf(marker);
  return path.startsWith("/") && i >= 0 ? path.slice(i + marker.length) : path;
}

// ── Titres d'outils ───────────────────────────────────────────

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Une ligne lisible pour un appel d'outil : « Edit src/app.ts », « bash: npm test »… */
export function toolTitle(name: string, input: unknown, repo: string): string {
  const i = isObj(input) ? input : {};
  const file = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path);
  if (file) return oneLine(`${name} ${relativePath(file, repo)}`);
  switch (name) {
    case "Bash":
      return oneLine(`bash: ${str(i.command) ?? ""}`);
    case "Grep":
    case "Glob":
      return oneLine(`${name} ${str(i.pattern) ?? ""}`);
    case "WebFetch":
      return oneLine(`WebFetch ${str(i.url) ?? ""}`);
    case "WebSearch":
      return oneLine(`WebSearch ${str(i.query) ?? ""}`);
    case "Task":
    case "Agent":
      return oneLine(`${name}: ${str(i.description) ?? str(i.prompt) ?? ""}`);
    case "TodoWrite":
      return `Plan de travail${Array.isArray(i.todos) ? ` (${i.todos.length} étapes)` : ""}`;
    default:
      return oneLine(name);
  }
}

function prettyInput(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return undefined;
  }
}

/** Texte d'un `tool_result` : une chaîne, ou une liste de blocs `{type:"text", text}`. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (isObj(b) && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n");
  return "";
}

const finish = (row: EventRow): EventRow => ({
  ...row,
  title: oneLine(redactSecrets(row.title)),
  detail: row.detail ? clip(redactSecrets(row.detail), MAX_DETAIL) : undefined,
});

// ── Normalisation ─────────────────────────────────────────────

/** Un événement du flux (une ligne JSON) → 0, 1 ou plusieurs événements affichables. */
export function normalizeStreamEvent(raw: unknown, repo: string): EventRow[] {
  if (!isObj(raw)) return [];
  const rows: EventRow[] = [];

  switch (raw.type) {
    case "system": {
      if (raw.subtype !== "init") return [];
      const bits = [str(raw.model), str(raw.permissionMode)].filter(Boolean).join(" · ");
      rows.push({ kind: "init", title: `Session démarrée${bits ? ` (${bits})` : ""}`, isError: false });
      break;
    }
    case "assistant": {
      const content = isObj(raw.message) && Array.isArray(raw.message.content) ? raw.message.content : [];
      for (const block of content) {
        if (!isObj(block)) continue;
        if (block.type === "text" && str(block.text)?.trim()) {
          const text = (block.text as string).trim();
          rows.push({ kind: "text", title: oneLine(text, 160), detail: text, isError: false });
        } else if (block.type === "tool_use" && str(block.name)) {
          const name = block.name as string;
          rows.push({ kind: "tool_use", tool: name, toolUseId: str(block.id), title: toolTitle(name, block.input, repo), detail: prettyInput(block.input), isError: false });
        }
      }
      break;
    }
    case "user": {
      const content = isObj(raw.message) && Array.isArray(raw.message.content) ? raw.message.content : [];
      for (const block of content) {
        if (!isObj(block) || block.type !== "tool_result") continue;
        const text = resultText(block.content).trim();
        const isError = block.is_error === true;
        rows.push({
          kind: "tool_result",
          toolUseId: str(block.tool_use_id),
          title: isError ? `Erreur : ${oneLine(text, 140) || "(sans message)"}` : oneLine(text, 140) || "(sortie vide)",
          detail: text || undefined,
          isError,
        });
      }
      break;
    }
    case "result": {
      const isError = raw.is_error === true || (typeof raw.subtype === "string" && raw.subtype !== "success");
      const text = str(raw.result)?.trim();
      rows.push({
        kind: "result",
        title: isError ? `Terminé avec erreur${typeof raw.subtype === "string" ? ` (${raw.subtype})` : ""}` : "Terminé",
        detail: text,
        isError,
      });
      break;
    }
    // Événements du relais lui-même (clone, création de l'issue, push, PR…) : { type:"log", message, level? }
    case "log": {
      const message = str(raw.message);
      if (!message) return [];
      rows.push({ kind: "log", title: oneLine(message), detail: message.length > MAX_TITLE ? message : undefined, isError: raw.level === "error" });
      break;
    }
    default:
      return [];
  }
  return rows.map(finish);
}

/** Informations de fin de run portées par l'événement `result` (coût, nombre de tours, message final, modèle). */
export interface RunInfo {
  costUsd?: number;
  turns?: number;
  summary?: string;
  model?: string;
  failed?: boolean;
}

export function extractRunInfo(raw: unknown): RunInfo {
  if (!isObj(raw)) return {};
  if (raw.type === "system" && raw.subtype === "init") return { model: str(raw.model) };
  if (raw.type !== "result") return {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  return {
    costUsd: num(raw.total_cost_usd),
    turns: num(raw.num_turns),
    summary: str(raw.result) ? clip(redactSecrets(raw.result as string).trim(), MAX_DETAIL) : undefined,
    failed: raw.is_error === true || (typeof raw.subtype === "string" && raw.subtype !== "success"),
  };
}

// ── États ─────────────────────────────────────────────────────

/**
 * Statut après un rapport du relais. Un état final ne change plus (un rapport tardif ne ressuscite pas un run arrêté).
 * Si un arrêt a été demandé, un échec rapporté par le relais (Claude tué) s'appelle « arrêté », pas « échec ».
 */
export function nextRunStatus(current: RunStatus, reported: RunStatus | undefined, stopRequested: boolean): RunStatus {
  if (isTerminal(current)) return current;
  if (!reported) return current === "QUEUED" ? "RUNNING" : current;
  if (reported === "FAILED" && stopRequested) return "STOPPED";
  return reported;
}

/** Arrêt demandé depuis le dashboard : immédiat si le run n'a pas démarré ou si le relais ne donne plus signe de vie, sinon différé (le relais tue Claude). */
export function stopOutcome(status: RunStatus, lastUpdateAt: Date, now: Date = new Date()): "already-final" | "stop-now" | "request" {
  if (isTerminal(status)) return "already-final";
  if (status === "QUEUED") return "stop-now";
  return now.getTime() - lastUpdateAt.getTime() > STALE_RUN_MS ? "stop-now" : "request";
}

export const RUN_STATUS_META: Record<RunStatus, { label: string; cls: string }> = {
  QUEUED: { label: "En attente", cls: "bg-muted text-muted-foreground" },
  RUNNING: { label: "En cours", cls: "bg-high/15 text-high" },
  SUCCESS: { label: "Terminé", cls: "bg-ok/15 text-ok" },
  FAILED: { label: "Échec", cls: "bg-urgent/15 text-urgent" },
  STOPPED: { label: "Arrêté", cls: "bg-muted text-muted-foreground" },
};

/** « 3 min 12 s » */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, "0")} s` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// ── Chronologie affichée ──────────────────────────────────────

interface TimelineEvent {
  seq: number;
  kind: RunEventKind;
  tool: string | null;
  toolUseId: string | null;
  title: string;
  detail: string | null;
  isError: boolean;
}

export interface TimelineItem {
  seq: number;
  kind: RunEventKind;
  tool: string | null;
  title: string;
  detail: string | null;
  isError: boolean;
  /** Pour un appel d'outil : sa sortie, dès qu'elle est arrivée (sinon l'outil tourne encore). */
  result?: { title: string; detail: string | null; isError: boolean };
}

/** Fusionne chaque résultat d'outil avec son appel (même `toolUseId`) : une ligne par action, comme dans un terminal. */
export function buildTimeline(events: readonly TimelineEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const byUse = new Map<string, TimelineItem>();
  for (const e of events) {
    if (e.kind === "tool_result" && e.toolUseId) {
      const call = byUse.get(e.toolUseId);
      if (call) {
        call.result = { title: e.title, detail: e.detail, isError: e.isError };
        continue;
      }
    }
    const item: TimelineItem = { seq: e.seq, kind: e.kind, tool: e.tool, title: e.title, detail: e.detail, isError: e.isError };
    items.push(item);
    if (e.kind === "tool_use" && e.toolUseId) byUse.set(e.toolUseId, item);
  }
  return items;
}

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** Fichiers que Claude a modifiés ou créés, dans l'ordre de première modification, sans doublon. */
export function touchedFiles(events: readonly Pick<TimelineEvent, "kind" | "tool" | "title">[]): string[] {
  const seen = new Set<string>();
  for (const e of events) {
    if (e.kind !== "tool_use" || !e.tool || !WRITE_TOOLS.has(e.tool)) continue;
    const path = e.title.slice(e.tool.length).trim();
    if (path) seen.add(path);
  }
  return [...seen];
}
