/**
 * Outils Claude Code autorisés / interdits selon le type de run, et limites (durée, budget).
 * Les listes ISSUE et SEO_AUDIT sont identiques à celles de relay-claude.mjs ; les interdits sont renforcés.
 */

import { readdirSync } from "node:fs";

export const RUN_KINDS = ["ISSUE", "SEO_AUDIT", "SUPERVISEUR", "PR_FIX", "PR_REVIEW"];

/** Outils autorisés : lecture/écriture de fichiers, git local, outils de build courants. Rien d'autre (pas de réseau, pas de gh, pas de push). */
export const ALLOWED_TOOLS = [
  "Read",
  "Glob",
  "Grep",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "TodoWrite",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(git log:*)",
  "Bash(git show:*)",
  "Bash(git add:*)",
  "Bash(git commit:*)",
  "Bash(npm:*)",
  "Bash(npx:*)",
  "Bash(node:*)",
  "Bash(pnpm:*)",
  "Bash(yarn:*)",
  "Bash(ls:*)",
  "Bash(mkdir:*)",
];
/** Le superviseur peut en plus lancer des sous-agents. */
export const SUPERVISEUR_ALLOWED_TOOLS = [...ALLOWED_TOOLS, "Task", "Agent"];

/** Règles d'interdiction de ~/.claude-env et ~/.config/gh (formes ~ et absolue de l'hôte) pour les outils donnés. */
function HOST_SECRET_RULES(tools) {
  return tools.flatMap((t) => [
    `${t}(~/.claude-env)`,
    `${t}(~/.claude-env/**)`,
    `${t}(~/.config/gh/**)`,
    `${t}(//home/node/.claude-env)`,
    `${t}(//home/node/.claude-env/**)`,
    `${t}(//home/node/.config/gh/**)`,
  ]);
}

/** Interdits explicites : réseau, push, conteneurs, SSH, options dangereuses, secrets, dossier d'OpenClaw. */
export const DISALLOWED_TOOLS = [
  "WebFetch",
  "WebSearch",
  "Read(//home/node/.openclaw/**)",
  "Edit(//home/node/.openclaw/**)",
  "Write(//home/node/.openclaw/**)",
  // Secrets de l'hôte : environnement Claude et jeton gh
  ...HOST_SECRET_RULES(["Read", "Edit", "Write"]),
  "Bash(git push:*)",
  "Bash(gh:*)",
  "Bash(curl:*)",
  "Bash(wget:*)",
  "Bash(git * --force*)",
  "Bash(git * -f *)",
  "Bash(*--force*)",
  "Bash(*--no-verify*)",
  "Bash(docker:*)",
  "Bash(ssh:*)",
  "Bash(scp:*)",
  "Bash(sudo:*)",
  "Bash(rm -rf /*)",
  // Secrets : l'exception « .env.example » ne peut pas s'exprimer ici, on interdit par prudence tous les .env.*
  "Read(**/.env)",
  "Read(**/.env.*)",
  "Edit(**/.env)",
  "Edit(**/.env.*)",
  "Write(**/.env)",
  "Write(**/.env.*)",
  "Bash(cat *.env*)",
];

/** Analyse SEO : lecture des fichiers du dossier de travail et recherche web, RIEN d'autre. */
export const SEO_ALLOWED_TOOLS = ["Read", "Glob", "Grep", "TodoWrite", "WebSearch", "WebFetch"];
export const SEO_DISALLOWED_TOOLS = [
  "Bash",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Read(//home/node/.openclaw/**)",
  "Glob(//home/node/.openclaw/**)",
  "Grep(//home/node/.openclaw/**)",
  ...HOST_SECRET_RULES(["Read", "Glob", "Grep", "Edit", "Write"]),
];

/** Outils de lecture couverts par les interdits de chemin du vérificateur. */
const READ_TOOLS = ["Read", "Glob", "Grep"];

/** Chemins système (forme absolue `//`) et du HOME (formes `~` et `//home/node`) que le vérificateur ne lit jamais. */
const SYSTEM_READ_PATHS = ["//proc/**", "//sys/**", "//etc/**", "//root/**"];
const HOME_READ_PATHS = [
  ".claude/**",
  ".claude.json",
  ".claude-env*",
  ".claude-env*/**",
  ".config/**",
  ".ssh/**",
  ".gitconfig",
  ".git-credentials",
  ".npmrc",
  ".openclaw/**",
];

/** Interdits de lecture bornée (Read/Glob/Grep) : système, HOME de l'utilisateur du relais. */
function BOUNDED_READ_RULES(tools) {
  return tools.flatMap((t) => [
    ...SYSTEM_READ_PATHS.map((p) => `${t}(${p})`),
    ...HOME_READ_PATHS.flatMap((p) => [`${t}(~/${p})`, `${t}(//home/node/${p})`]),
  ]);
}

/**
 * Vérification d'une pull request par un second agent : lecture seule STRICTE du dossier de travail (pr/, base/, diff.patch,
 * fichiers.txt). Ni Bash (donc ni git ni gh), ni écriture, ni réseau, ni sous-agent.
 */
export const VERIFIER_ALLOWED_TOOLS = ["Read", "Glob", "Grep"];
export const VERIFIER_DISALLOWED_TOOLS = [...new Set([
  "Bash",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Task",
  "Agent",
  "TodoWrite",
  "WebFetch",
  "WebSearch",
  ...DISALLOWED_TOOLS,
  ...HOST_SECRET_RULES(["Glob", "Grep"]),
  "Glob(//home/node/.openclaw/**)",
  "Grep(//home/node/.openclaw/**)",
  ...BOUNDED_READ_RULES(["Read", "Glob", "Grep"]),
])];

/** Forme absolue `//chemin` d'un dossier de l'hôte (séparateurs normalisés, sans barre finale). */
function absoluteRuleBase(dir) {
  const d = String(dir).split(String.fromCharCode(92)).join("/").replace(/\/+$/, "");
  return d.startsWith("/") ? `/${d}` : d;
}

/** Dossiers du relais (cache git, worktrees, état, analyses SEO) interdits de lecture au vérificateur, pour le dossier de travail donné. */
export function workRootReadRules(workRoot, extraDirs = []) {
  const rules = [];
  if (typeof workRoot === "string" && workRoot.trim()) {
    const root = absoluteRuleBase(workRoot.trim());
    rules.push(...READ_TOOLS.flatMap((t) => ["cache/**", "wt/**", "state/**", "seo-*/**"].map((p) => `${t}(${root}/${p})`)));
  }
  // Dossiers d'état et de verrous du relais (hors du dossier de travail par défaut) : jamais lisibles non plus.
  for (const dir of extraDirs) {
    if (typeof dir !== "string" || !dir.trim()) continue;
    const base = absoluteRuleBase(dir.trim());
    rules.push(...READ_TOOLS.map((t) => `${t}(${base}/**)`));
  }
  return rules;
}

/** Dossier de vérification d'un run : `rev-<id assaini>` (voir verifier.mjs, reviewDirName). */
const REVIEW_DIR_RE = /^rev-[A-Za-z0-9_-]+$/;

/**
 * Interdits de lecture des dossiers de vérification des AUTRES runs (`rev-<id>`), frères du dossier de travail du vérificateur dans
 * `workRoot`. Le dossier du run lui-même (`ownDir`) reste lisible : c'est son répertoire courant. Un motif générique `rev-*` bloquerait
 * aussi le sien, donc chaque dossier voisin est interdit par son nom exact. `siblings` : noms présents dans `workRoot` (lus si absents).
 */
export function otherReviewDirReadRules(workRoot, ownDir, siblings) {
  if (typeof workRoot !== "string" || !workRoot.trim() || typeof ownDir !== "string" || !REVIEW_DIR_RE.test(ownDir)) return [];
  const root = absoluteRuleBase(workRoot.trim());
  let names = siblings;
  if (!Array.isArray(names)) {
    try {
      names = readdirSync(workRoot.trim());
    } catch {
      names = [];
    }
  }
  const others = [...new Set(names.filter((n) => typeof n === "string" && REVIEW_DIR_RE.test(n) && n !== ownDir))];
  return others.flatMap((n) => READ_TOOLS.flatMap((t) => [`${t}(${root}/${n})`, `${t}(${root}/${n}/**)`]));
}

const unknownKind = (kind) => new Error(`Type de run inconnu : ${String(kind)}`);

/** { allowed, disallowed } du type de run. */
export function toolsFor(kind) {
  switch (kind) {
    case "SEO_AUDIT":
      return { allowed: SEO_ALLOWED_TOOLS, disallowed: SEO_DISALLOWED_TOOLS };
    case "ISSUE":
      return { allowed: ALLOWED_TOOLS, disallowed: DISALLOWED_TOOLS };
    case "PR_FIX":
      return { allowed: ALLOWED_TOOLS, disallowed: DISALLOWED_TOOLS };
    case "SUPERVISEUR":
      return { allowed: SUPERVISEUR_ALLOWED_TOOLS, disallowed: DISALLOWED_TOOLS };
    case "PR_REVIEW":
      return { allowed: VERIFIER_ALLOWED_TOOLS, disallowed: VERIFIER_DISALLOWED_TOOLS };
    default:
      throw unknownKind(kind);
  }
}

const REQUIRED_DISALLOWED = ["Bash(git push:*)", "Bash(docker:*)", "Bash(ssh:*)", "Read(//home/node/.openclaw/**)", "Read(~/.claude-env/**)", "Read(~/.config/gh/**)"];
const BAD_COMMAND = /(^|[\s(])(docker|ssh|scp|sudo|curl|wget|gh)(\s|:|\)|$)/i;
const BAD_SUBSTRING = /push|--force|--no-verify|\.env|openclaw|claude-env|\.config\/gh/i;

/**
 * Garde-fou : lève une Error si une entrée autorisée est dangereuse, ou si les interdits de base manquent.
 * `kind` : SEO_AUDIT autorise WebFetch / WebSearch (recherche des concurrents) et exige l'interdiction globale de Bash.
 */
export function assertSafeToolLists({ allowed, disallowed }, kind) {
  if (kind === "PR_REVIEW") {
    for (const entry of allowed ?? []) {
      if (!VERIFIER_ALLOWED_TOOLS.includes(String(entry))) throw new Error(`Outil interdit au vérificateur dans la liste autorisée : ${String(entry)}`);
    }
    for (const req of ["Bash", "Edit", "Write", "WebFetch", "WebSearch", "Bash(git push:*)"]) {
      if (!(disallowed ?? []).includes(req)) throw new Error(`Interdit du vérificateur manquant : ${req}`);
    }
  }
  for (const entry of allowed ?? []) {
    const e = String(entry);
    if (/^(WebFetch|WebSearch)(\(|$)/.test(e)) {
      if (kind !== "SEO_AUDIT") throw new Error(`Outil réseau interdit dans la liste autorisée : ${e}`);
      continue;
    }
    if (BAD_SUBSTRING.test(e) || BAD_COMMAND.test(e)) throw new Error(`Outil dangereux dans la liste autorisée : ${e}`);
  }
  const need = kind === "SEO_AUDIT" ? ["Bash", "Read(//home/node/.openclaw/**)", "Read(~/.claude-env/**)", "Read(~/.config/gh/**)"] : REQUIRED_DISALLOWED;
  for (const req of need) {
    if (!(disallowed ?? []).includes(req)) throw new Error(`Interdit de base manquant : ${req}`);
  }
}

/** Arguments de `claude` pour ce type de run (mêmes que claudeArgs / seoClaudeArgs de relay-claude.mjs). */
export function claudeArgsFor(kind, { model, budget, workRoot, stateDir, reviewDir, reviewSiblings } = {}) {
  const lists = toolsFor(kind);
  assertSafeToolLists(lists, kind);
  // Vérificateur : interdits de chemin propres au dossier de travail du relais, et aucun serveur MCP chargé.
  const disallowed = kind === "PR_REVIEW" ? [...new Set([...lists.disallowed, ...workRootReadRules(workRoot, [stateDir]), ...otherReviewDirReadRules(workRoot, reviewDir, reviewSiblings)])] : lists.disallowed;
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    kind === "SEO_AUDIT" || kind === "PR_REVIEW" ? "default" : "acceptEdits",
    "--allowedTools",
    ...lists.allowed,
    "--disallowedTools",
    ...disallowed,
    ...(kind === "PR_REVIEW" ? ["--strict-mcp-config"] : []),
    ...(budget ? ["--max-budget-usd", String(budget)] : []),
    ...(model ? ["--model", model] : []),
  ];
}

/** Nombre strictement positif lu dans l'environnement, sinon la valeur par défaut. */
function positive(raw, dflt) {
  const s = String(raw ?? "").trim();
  if (!s) return dflt;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

/** Limites du type de run : { maxMs, budget } (+ maxSubagents pour le superviseur, borné 1..3). */
export function limitsFor(kind, env = {}) {
  const e = env ?? {};
  const MIN = 60_000;
  switch (kind) {
    case "ISSUE":
      return { maxMs: positive(e.MC_CLAUDE_MAX_MINUTES, 45) * MIN, budget: positive(e.MC_CLAUDE_MAX_BUDGET_USD, 5) };
    case "SEO_AUDIT":
      return { maxMs: positive(e.MC_SEO_MAX_MINUTES, 30) * MIN, budget: positive(e.MC_CLAUDE_MAX_BUDGET_USD, 5) };
    case "SUPERVISEUR": {
      const sub = Math.floor(positive(e.MC_SUPERVISOR_MAX_SUBAGENTS, 3));
      return {
        maxMs: positive(e.MC_SUPERVISOR_MAX_MINUTES, 45) * MIN,
        budget: positive(e.MC_SUPERVISOR_MAX_BUDGET_USD, 5),
        maxSubagents: Math.min(3, Math.max(1, sub)),
      };
    }
    case "PR_FIX":
      return { maxMs: positive(e.MC_PR_FIX_MAX_MINUTES, 30) * MIN, budget: positive(e.MC_PR_FIX_MAX_BUDGET_USD, 3) };
    case "PR_REVIEW":
      return { maxMs: positive(e.MC_VERIFIER_MAX_MINUTES, 10) * MIN, budget: positive(e.MC_VERIFIER_MAX_BUDGET_USD, 1) };
    default:
      throw unknownKind(kind);
  }
}