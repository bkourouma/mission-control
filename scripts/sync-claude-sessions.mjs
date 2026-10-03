#!/usr/bin/env node
/**
 * Sessions Claude du PC → Mission Control.
 *
 * Chaque session ouverte (Claude Desktop ou Claude Code) s'inscrit dans ~/.claude/sessions/<pid>.json et écrit son
 * transcript dans ~/.claude/projects/<dossier>/<sessionId>.jsonl. Cet agent :
 *   1. repère les sessions ouvertes (processus vivant) et celles qui ont bougé dans les dernières 24 h ;
 *   2. lit chaque transcript À PARTIR DE L'OCTET où le dashboard en est (GET /api/ingest/sessions) ;
 *   3. réduit chaque ligne en événement lisible — messages, titres d'outils, jamais le contenu des fichiers lus ni
 *      les sorties de commandes — et masque les secrets courants : seul ce résultat quitte le PC ;
 *   4. POST /api/ingest/sessions.
 *
 * Configuration (variables d'environnement, ou fichier JSON {"url":"…","token":"…"} ; les variables priment) :
 *   DASHBOARD_URL         adresse du dashboard (défaut http://127.0.0.1:3200 : tunnel SSH vers le VPS)
 *   INGEST_TOKEN          jeton du webhook (obligatoire, jamais affiché)
 *   MC_SESSIONS_CONFIG    fichier de configuration (défaut ~/.mission-control-sessions.json)
 *   CLAUDE_HOME           dossier de Claude (défaut ~/.claude)
 *
 * Options : --watch (tourne en continu) · --interval N (secondes entre deux relevés, défaut 5) · --dry-run (affiche, n'envoie rien)
 * Code de sortie : 0 = ok ; 1 = dashboard injoignable ou envoi refusé ; 2 = mauvais usage / jeton manquant.
 *
 * Node >= 20, aucune dépendance. Aucun shell : appels par execFile.
 */
import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "http://127.0.0.1:3200";
const HTTP_TIMEOUT_MS = 20_000;
const INITIAL_TAIL = 512 * 1024; // première vue d'une session déjà longue : on ne remonte pas plus loin que ça
const META_TAIL = 256 * 1024; // lecture de la fin du fichier pour retrouver dossier / titre / modèle
const MAX_READ = 4 * 1024 * 1024; // octets lus par session et par relevé
const MAX_EVENTS = 200; // limite du serveur par session et par envoi
const MAX_SESSIONS = 40; // idem, par rapport
const RECENT_MS = 24 * 3600_000; // une session fermée depuis moins que ça reste suivie (pour voir sa fin)
const HEARTBEAT_MS = 20_000; // une session ouverte est re-signalée au moins toutes les 20 s
const REMOTE_TTL_MS = 10 * 60_000;
const PROMPT_DETAIL = 2000;
const TEXT_DETAIL = 4000;
const TOOL_DETAIL = 1500;

// ───────────────────────── logique pure ─────────────────────────

// Miroir de redactSecrets (src/lib/claude-run-events.ts) : le masquage se fait ICI, avant l'envoi ; le serveur le refait par prudence.
const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  /\bsk-[A-Za-z0-9]{32,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
const ASSIGNED_SECRET = /\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)[^\s"']{6,}\3/gi;

export function redact(text) {
  let out = String(text ?? "");
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[masqué]");
  return out.replace(ASSIGNED_SECRET, (_m, name, sep, quote) => `${name}${sep}${quote}[masqué]${quote}`);
}

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const oneLine = (s, max) => clip(String(s).replace(/\s+/g, " ").trim(), max);
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v) => (typeof v === "string" && v ? v : undefined);

/** Retire le dossier de travail d'un chemin (Windows ou Unix, casse ignorée) : « D:\APP\x\src\a.ts » → « src\a.ts ». */
export function relativize(text, cwd) {
  if (!cwd) return text;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forms = new Set([cwd, cwd.replace(/\\/g, "/"), cwd.replace(/\//g, "\\")]);
  let out = text;
  for (const f of forms) out = out.replace(new RegExp(`${esc(f.replace(/[\\/]+$/, ""))}[\\\\/]`, "gi"), "");
  return out;
}

/** Une ligne lisible pour un appel d'outil : « Edit src/app.ts », « bash: npm test »… (miroir de toolTitle côté dashboard) */
export function toolTitle(name, input, cwd) {
  const i = isObj(input) ? input : {};
  const file = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path);
  let title;
  if ((name === "Grep" || name === "Glob") && str(i.pattern)) title = `${name} ${i.pattern}`;
  else if (file) title = `${name} ${file}`;
  else
    switch (name) {
      case "Bash":
        title = `bash: ${str(i.command) ?? ""}`;
        break;
      case "Grep":
      case "Glob":
        title = `${name} ${str(i.pattern) ?? ""}`;
        break;
      case "WebFetch":
        title = `WebFetch ${str(i.url) ?? ""}`;
        break;
      case "WebSearch":
        title = `WebSearch ${str(i.query) ?? ""}`;
        break;
      case "Task":
      case "Agent":
        title = `${name}: ${str(i.description) ?? str(i.prompt) ?? ""}`;
        break;
      case "TodoWrite":
        title = `Plan de travail${Array.isArray(i.todos) ? ` (${i.todos.length} étapes)` : ""}`;
        break;
      default:
        title = name;
    }
  return oneLine(redact(relativize(title, cwd)), 200);
}

/** Seules les commandes et les consignes de sous-agents gardent un détail ; pour tout le reste (Write, Edit…) le contenu reste sur le PC. */
function toolDetail(name, input, cwd) {
  const i = isObj(input) ? input : {};
  const text = name === "Bash" ? str(i.command) : name === "Task" || name === "Agent" ? str(i.prompt) : undefined;
  return text ? clip(redact(relativize(text, cwd)), TOOL_DETAIL) : undefined;
}

/** Enlève les balises que Claude Code ajoute au message de l'utilisateur ; vide = ce n'est pas un vrai message. */
export function userPromptText(raw) {
  const text = String(raw ?? "")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, "[contenu collé]")
    .trim();
  if (!text) return "";
  // Commandes « / », sorties locales, avertissements internes, reprise de conversation : du bruit, pas un message.
  if (/^<(command-|local-command|task-notification)/.test(text) || /^Caveat:/.test(text) || /^This session is being continued/.test(text)) return "";
  return text;
}

/**
 * Une ligne du transcript → { events, meta }.
 * `events` : zéro, un ou plusieurs événements déjà réduits ; `meta` : ce que la ligne apprend sur la session.
 * Tout ce qui est inconnu est ignoré : le format du transcript n'est pas figé par Anthropic.
 */
export function parseTranscriptLine(j, cwdHint) {
  const events = [];
  const meta = {};
  if (!isObj(j)) return { events, meta };
  if (j.type === "custom-title" && str(j.customTitle)) meta.title = oneLine(redact(j.customTitle), 200);
  if (str(j.cwd)) meta.cwd = j.cwd;
  if (str(j.gitBranch)) meta.branch = j.gitBranch;
  if (str(j.entrypoint)) meta.entrypoint = j.entrypoint;
  if (str(j.timestamp)) meta.at = j.timestamp;
  if (j.type === "assistant" && isObj(j.message) && str(j.message.model)) meta.model = j.message.model;
  if (j.isSidechain === true || j.isMeta === true) return { events, meta }; // sous-agents et messages internes
  const cwd = meta.cwd ?? cwdHint;
  const at = meta.at;
  const content = isObj(j.message) ? j.message.content : undefined;

  if (j.type === "assistant" && Array.isArray(content)) {
    for (const b of content) {
      if (!isObj(b)) continue;
      if (b.type === "text" && str(b.text)?.trim()) {
        const text = redact(b.text.trim());
        events.push({ kind: "text", title: oneLine(text, 160), detail: clip(text, TEXT_DETAIL), isError: false, at });
      } else if (b.type === "tool_use" && str(b.name)) {
        events.push({ kind: "tool_use", tool: b.name, toolUseId: str(b.id), title: toolTitle(b.name, b.input, cwd), detail: toolDetail(b.name, b.input, cwd), isError: false, at });
      }
    }
  } else if (j.type === "user" && isObj(j.message)) {
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    for (const b of blocks) {
      if (!isObj(b)) continue;
      if (b.type === "text") {
        const text = userPromptText(b.text);
        if (text) events.push({ kind: "prompt", title: oneLine(redact(text), 160), detail: clip(redact(text), PROMPT_DETAIL), isError: false, at });
      } else if (b.type === "tool_result") {
        // Le contenu d'un résultat (fichier lu, sortie de commande) ne part jamais : seul compte « réussi / en erreur ».
        const isError = b.is_error === true;
        const raw = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c) => (isObj(c) && typeof c.text === "string" ? c.text : "")).join(" ") : "";
        events.push({ kind: "tool_result", toolUseId: str(b.tool_use_id), title: isError ? `Erreur : ${oneLine(redact(relativize(raw, cwd)), 140) || "(sans message)"}` : "Terminé", isError, at });
      }
    }
  }
  return { events, meta };
}

/** Octets [start, fin) d'un fichier → lignes complètes avec leur octet de fin ; la dernière ligne incomplète n'est pas rendue. */
export function readLines(path, start, { maxBytes = MAX_READ, dropFirstPartial = false } = {}) {
  const size = statSync(path).size;
  if (start >= size) return { lines: [], size, truncated: false };
  const len = Math.min(size - start, maxBytes);
  const buf = Buffer.alloc(len);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, len, start);
  } finally {
    closeSync(fd);
  }
  const lines = [];
  let from = 0;
  if (dropFirstPartial) {
    const nl = buf.indexOf(10);
    if (nl < 0) return { lines, size, truncated: len < size - start };
    from = nl + 1;
  }
  for (let nl = buf.indexOf(10, from); nl >= 0; nl = buf.indexOf(10, from)) {
    lines.push({ text: buf.toString("utf8", from, nl), end: start + nl + 1 });
    from = nl + 1;
  }
  return { lines, size, truncated: len < size - start };
}

/** « git@github.com:o/d.git », « https://github.com/o/d » → « o/d » ; null si ce n'est pas GitHub. */
export function repoFromRemote(url) {
  const m = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? "").trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Sortie de `tasklist /FO CSV /NH` (Windows) ou `ps -A -o pid=,comm=` (Unix) → Map pid → nom de l'exécutable en minuscules. */
export function parseProcessList(stdout, platform) {
  const map = new Map();
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (platform === "win32") {
      const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
      if (m) map.set(Number(m[2]), m[1].toLowerCase());
    } else {
      const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
      if (m) map.set(Number(m[1]), basename(m[2]).toLowerCase());
    }
  }
  return map;
}

/** Le processus du registre est bien une session Claude (et pas un numéro réattribué à un autre programme après un redémarrage). */
export const isClaudeProcess = (name) => !!name && /claude|node|bun/.test(name);

// ───────────────────────── entrées / sorties ─────────────────────────

function run(exe, args, timeout = 5000) {
  return new Promise((resolveP, reject) => {
    execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolveP(String(stdout))));
  });
}

export async function listProcesses(platform = process.platform) {
  try {
    const out = platform === "win32" ? await run("tasklist", ["/FO", "CSV", "/NH"], 15_000) : await run("ps", ["-A", "-o", "pid=,comm="], 15_000);
    return parseProcessList(out, platform);
  } catch {
    return null; // inconnu : on ne conclut pas qu'une session est fermée
  }
}

export async function gitRepoOf(cwd) {
  if (!cwd || !existsSync(cwd)) return null;
  try {
    return repoFromRemote(await run("git", ["-C", cwd, "remote", "get-url", "origin"]));
  } catch {
    return null;
  }
}

/** Sessions inscrites dans ~/.claude/sessions : [{ sessionId, pid, cwd, startedAt, name, entrypoint }] */
export function readRegistry(claudeHome) {
  const dir = join(claudeHome, "sessions");
  const out = [];
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return out;
  }
  for (const n of names) {
    try {
      const j = JSON.parse(readFileSync(join(dir, n), "utf8"));
      if (typeof j.sessionId === "string" && Number.isInteger(j.pid)) out.push({ sessionId: j.sessionId, pid: j.pid, cwd: str(j.cwd), startedAt: Number(j.startedAt) || null, name: str(j.name), entrypoint: str(j.entrypoint) });
    } catch {
      /* fichier en cours d'écriture : au prochain relevé */
    }
  }
  return out;
}

/** Transcripts : Map sessionId → { path, mtimeMs, size } (le même identifiant ne vit que dans un dossier de projet). */
export function scanTranscripts(claudeHome) {
  const map = new Map();
  const root = join(claudeHome, "projects");
  let dirs = [];
  try {
    dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return map;
  }
  for (const d of dirs) {
    let files = [];
    try {
      files = readdirSync(join(root, d.name)).filter((f) => f.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const f of files) {
      try {
        const path = join(root, d.name, f);
        const st = statSync(path);
        const id = f.slice(0, -".jsonl".length);
        const prev = map.get(id);
        if (!prev || st.mtimeMs > prev.mtimeMs) map.set(id, { path, mtimeMs: st.mtimeMs, size: st.size });
      } catch {
        /* supprimé entre-temps */
      }
    }
  }
  return map;
}

async function dashboardFetch(base, token, method, body, fetchFn = fetch) {
  let res;
  try {
    res = await fetchFn(`${base}/api/ingest/sessions`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`dashboard injoignable (${base}) : ${e?.cause?.code ?? e?.message ?? e}`);
  }
  if (res.status === 401) throw new Error("jeton refusé par le dashboard (401) : vérifie INGEST_TOKEN");
  if (!res.ok) throw new Error(`dashboard : HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`.trim());
  return res.json();
}

// ───────────────────────── l'agent ─────────────────────────

/**
 * Un agent garde en mémoire où en est le serveur pour chaque session. `cycle()` = un relevé complet.
 * Dépendances injectables (tests) : fetchFn, procs() → Map|null, repoOf(cwd), now().
 */
export function createAgent({ base, token, claudeHome, host = hostname(), dryRun = false, fetchFn = fetch, procs = listProcesses, repoOf = gitRepoOf, now = () => Date.now(), log = () => {} }) {
  const cursors = new Map(); // sessionId → octet du serveur
  let cursorsLoadedAt = 0;
  const sent = new Map(); // sessionId → { live, sentAt }
  const metas = new Map(); // sessionId → métadonnées déjà connues
  const remotes = new Map(); // cwd → { repo, at }

  async function repoFor(cwd) {
    if (!cwd) return null;
    const hit = remotes.get(cwd);
    if (hit && now() - hit.at < REMOTE_TTL_MS) return hit.repo;
    const repo = await repoOf(cwd);
    remotes.set(cwd, { repo, at: now() });
    return repo;
  }

  async function cycle() {
    const t = now();
    if (!dryRun && (cursors.size === 0 || t - cursorsLoadedAt > 5 * 60_000)) {
      const data = await dashboardFetch(base, token, "GET", undefined, fetchFn);
      cursors.clear();
      for (const [id, c] of Object.entries(data?.cursors ?? {})) cursors.set(id, Number(c) || 0);
      cursorsLoadedAt = t;
    }

    const processes = await procs();
    const registry = readRegistry(claudeHome);
    const files = scanTranscripts(claudeHome);
    const regById = new Map();
    for (const r of registry) {
      const alive = processes ? isClaudeProcess(processes.get(r.pid)) : true;
      if (alive) regById.set(r.sessionId, r);
    }

    // Candidats : sessions ouvertes d'abord, puis celles qui ont bougé récemment.
    const ids = new Set([...regById.keys()].filter((id) => files.has(id)));
    const recent = [...files.entries()].filter(([id, f]) => !ids.has(id) && t - f.mtimeMs < RECENT_MS).sort((a, b) => b[1].mtimeMs - a[1].mtimeMs);
    for (const [id] of recent) if (ids.size < MAX_SESSIONS) ids.add(id);

    const sessions = [];
    const advance = new Map(); // sessionId → { fromCursor, cursor } à retenir si l'envoi réussit
    let more = false;
    for (const id of ids) {
      const f = files.get(id);
      const reg = regById.get(id);
      const live = !!reg;
      const known = cursors.has(id);
      let from = known ? cursors.get(id) : f.size > INITIAL_TAIL ? f.size - INITIAL_TAIL : 0;
      const reset = known && from > f.size; // transcript réécrit
      if (reset) from = 0;
      const prev = sent.get(id);
      const changed = !prev || prev.live !== live || from < f.size || reset;
      if (!changed && !(live && t - prev.sentAt > HEARTBEAT_MS)) continue;

      const read = readLines(f.path, from, { dropFirstPartial: !known && from > 0 });
      const events = [];
      let cursor = from;
      let consumedAll = true;
      const meta = { ...(metas.get(id) ?? {}) };
      for (const l of read.lines) {
        let parsed = null;
        try {
          parsed = parseTranscriptLine(JSON.parse(l.text), meta.cwd);
        } catch {
          /* ligne illisible : on passe */
        }
        if (parsed) {
          if (events.length > 0 && events.length + parsed.events.length > MAX_EVENTS) {
            consumedAll = false;
            break;
          }
          for (const [k, v] of Object.entries(parsed.meta)) if (k !== "at" && v !== undefined) meta[k] = v;
          events.push(...parsed.events);
        }
        cursor = l.end;
      }
      // Reste à lire (envoi plafonné à 200 événements, ou lecture plafonnée en octets) : on enchaîne sans attendre.
      if (!consumedAll || read.truncated) more = true;

      // Rien dans le morceau lu (session vue sans nouvelle ligne) : on retrouve dossier / titre / modèle dans la fin du fichier.
      if (!meta.cwd) {
        const tail = readLines(f.path, Math.max(0, f.size - META_TAIL), { dropFirstPartial: f.size > META_TAIL }).lines;
        for (const l of tail) {
          try {
            for (const [k, v] of Object.entries(parseTranscriptLine(JSON.parse(l.text), undefined).meta)) if (k !== "at" && v !== undefined) meta[k] = v;
          } catch {
            /* ligne illisible */
          }
        }
      }
      metas.set(id, meta);

      const title = meta.title ?? (reg?.name ? oneLine(redact(reg.name), 200) : undefined);
      const firstPrompt = events.find((e) => e.kind === "prompt");
      sessions.push({
        sessionId: id,
        cwd: reg?.cwd ?? meta.cwd ?? null,
        repo: await repoFor(reg?.cwd ?? meta.cwd),
        title: title ?? (!known && firstPrompt ? oneLine(firstPrompt.title, 80) : undefined),
        branch: meta.branch ?? null,
        entrypoint: reg?.entrypoint ?? meta.entrypoint ?? null,
        model: meta.model ?? null,
        live,
        startedAt: reg?.startedAt ? new Date(reg.startedAt).toISOString() : null,
        lastActivityAt: new Date(f.mtimeMs).toISOString(),
        fromCursor: reset ? undefined : from,
        cursor,
        ...(reset ? { reset: true } : {}),
        events: events.map(({ at, ...e }) => (at ? { ...e, at } : e)),
      });
      advance.set(id, { live });
    }

    if (sessions.length === 0) return { sent: 0, events: 0, more: false };
    const evCount = sessions.reduce((n, s) => n + s.events.length, 0);
    if (dryRun) {
      log(JSON.stringify({ host, sessions }, null, 2));
      return { sent: sessions.length, events: evCount, more: false };
    }
    for (let i = 0; i < sessions.length; i += MAX_SESSIONS) {
      const res = await dashboardFetch(base, token, "POST", { host, sessions: sessions.slice(i, i + MAX_SESSIONS) }, fetchFn);
      for (const [id, c] of Object.entries(res?.cursors ?? {})) cursors.set(id, Number(c) || 0);
    }
    for (const [id, a] of advance) sent.set(id, { live: a.live, sentAt: t });
    // Une session dont le serveur est resté en arrière (envoi ignoré) sera relue depuis l'octet du serveur au prochain relevé.
    return { sent: sessions.length, events: evCount, more };
  }

  return { cycle };
}

// ───────────────────────── ligne de commande ─────────────────────────

export function parseArgs(argv) {
  const opts = { watch: false, dryRun: false, interval: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--watch") opts.watch = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--interval" || a.startsWith("--interval=")) {
      const n = Number(a === "--interval" ? argv[++i] : a.slice("--interval=".length));
      if (!Number.isFinite(n) || n < 1 || n > 3600) return { error: "--interval attend un nombre de secondes entre 1 et 3600." };
      opts.interval = n;
    } else return { error: `Option inconnue : ${a} (options : --watch, --interval N, --dry-run).` };
  }
  return opts;
}

function loadConfig(env) {
  const file = env.MC_SESSIONS_CONFIG || join(homedir(), ".mission-control-sessions.json");
  let cfg = {};
  try {
    cfg = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    /* pas de fichier : les variables d'environnement suffisent */
  }
  return { token: (env.INGEST_TOKEN || cfg.token || "").trim(), base: String(env.DASHBOARD_URL || cfg.url || DEFAULT_URL).replace(/\/+$/, "") };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Point d'entrée testable : renvoie le code de sortie. */
export async function main({ argv = process.argv.slice(2), env = process.env, log = console.log, logError = console.error, agentDeps = {} } = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    logError(opts.error);
    return 2;
  }
  const { token, base } = loadConfig(env);
  if (!token && !opts.dryRun) {
    logError("INGEST_TOKEN manquant : définis la variable d'environnement INGEST_TOKEN, ou le champ « token » de ~/.mission-control-sessions.json.");
    return 2;
  }
  const redactToken = (s) => (token ? String(s).split(token).join("***") : String(s));
  const claudeHome = env.CLAUDE_HOME || join(homedir(), ".claude");
  const agent = createAgent({ base, token, claudeHome, dryRun: opts.dryRun, log, ...agentDeps });

  let lastError = "";
  for (;;) {
    let more = false;
    try {
      const r = await agent.cycle();
      if (r.sent) log(`${new Date().toLocaleTimeString("fr-FR")} : ${r.sent} session(s), ${r.events} événement(s) envoyé(s)${opts.dryRun ? " (dry-run)" : ""}.`);
      more = r.more;
      if (lastError) log("Dashboard de nouveau joignable.");
      lastError = "";
    } catch (e) {
      const msg = redactToken(e?.message ?? e);
      if (!opts.watch) {
        logError(msg);
        return 1;
      }
      if (msg !== lastError) logError(`${msg} — nouvel essai toutes les ${opts.interval} s.`); // une seule fois par panne
      lastError = msg;
    }
    if (!opts.watch) return 0;
    if (!more) await sleep(opts.interval * 1000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`Erreur inattendue : ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}
