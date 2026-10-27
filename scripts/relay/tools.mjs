/**
 * Outils Claude Code autorisés / interdits selon le type de run, et limites (durée, budget).
 * Les listes ISSUE et SEO_AUDIT sont identiques à celles de relay-claude.mjs ; les interdits sont renforcés.
 */

export const RUN_KINDS = ["ISSUE", "SEO_AUDIT", "SUPERVISEUR", "PR_FIX"];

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
export function claudeArgsFor(kind, { model, budget } = {}) {
  const lists = toolsFor(kind);
  assertSafeToolLists(lists, kind);
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    kind === "SEO_AUDIT" ? "default" : "acceptEdits",
    "--allowedTools",
    ...lists.allowed,
    "--disallowedTools",
    ...lists.disallowed,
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
    default:
      throw unknownKind(kind);
  }
}
