/**
 * Prévisualisation d'un site dans un worktree isolé : détection des commandes (installation, construction, démarrage),
 * environnement filtré, exécution d'étapes bornées dans le temps, démarrage d'un serveur sur la boucle locale (127.0.0.1, ou
 * localhost pour Next.js ; port d'une plage dédiée) et arrêt propre de l'arbre de processus.
 *
 * Linux (cible) : les enfants sont lancés `detached` (leur propre groupe), l'arrêt vise le groupe (SIGTERM puis SIGKILL).
 * Windows (poste de dev) : arrêt par `taskkill /PID <pid> /T /F`.
 * Garde-fou : on n'arrête jamais que des PID précis (jamais ≤ 1), jamais par nom de processus.
 * Node >= 20, aucune dépendance.
 */
import { execFile, spawn } from "node:child_process";
import { lookup as dnsLookup } from "node:dns/promises";
import { closeSync, fstatSync, mkdirSync, openSync, readSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { dirname, join } from "node:path";

export const DEFAULT_PORT_RANGE = { min: 4100, max: 4199 };
const MAX_PORT_SPAN = 1000;
const BUFFER_KEEP_CHARS = 200_000;
const LOG_TAIL_BYTES = 100_000;
const IS_WINDOWS = process.platform === "win32";
// Ports >= 1024 interdits par Fetch (les plages de preview excluent déjà les ports système).
// https://fetch.spec.whatwg.org/#port-blocking — 4190 se trouve dans la plage par défaut.
const FETCH_BLOCKED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

// ───────────────────────── logique pure ─────────────────────────

/** « 4100-4199 » → { min, max } ; tout ce qui est absent, invalide, inversé, hors 1024..65535 ou trop large → plage par défaut. */
export function parsePortRange(raw) {
  const m = /^\s*(\d{1,5})\s*-\s*(\d{1,5})\s*$/.exec(typeof raw === "string" ? raw : "");
  if (!m) return { ...DEFAULT_PORT_RANGE };
  const min = Number(m[1]);
  const max = Number(m[2]);
  if (min > max || min < 1024 || max > 65535 || max - min + 1 > MAX_PORT_SPAN) return { ...DEFAULT_PORT_RANGE };
  return { min, max };
}

/** Teste si un port est libre sur 127.0.0.1 (ouverture puis fermeture immédiate). */
export function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

/** Premier port libre et autorisé par Fetch : départ aléatoire, puis parcours circulaire. */
export async function pickFreePort(range = DEFAULT_PORT_RANGE, { isFree = isPortFree } = {}) {
  const { min, max } = range;
  const size = max - min + 1;
  const start = Math.floor(Math.random() * size);
  for (let i = 0; i < size; i++) {
    const port = min + ((start + i) % size);
    if (FETCH_BLOCKED_PORTS.has(port)) continue;
    if (await isFree(port)) return port;
  }
  throw new Error(`Aucun port libre dans la plage ${min}-${max}`);
}

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[masqué]"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "[masqué]"],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, "[masqué]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [masqué]"],
  [/\b(Authorization\s*[:=]\s*)Basic\s+[A-Za-z0-9+/]{4,}={0,2}/gi, "$1Basic [masqué]"],
  [/\bnpm_[A-Za-z0-9]{20,}/g, "[masqué]"],
  // options de ligne de commande : --token xxx, --password=xxx, --api-key xxx…
  [/(--(?:token|password|passwd|secret|api-key|apikey|auth)(?:=|\s+))("[^"\r\n]*"|'[^'\r\n]*'|[^\s"';&|]+)/gi, "$1[masqué]"],
  // identifiants dans une adresse : https://utilisateur:mdp@hote
  [/(:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1[masqué]@"],
  [
    /\b([A-Z0-9_]*(?:MOT_DE_PASSE|PASSWORD|SECRET|TOKEN|API_KEY)[A-Z0-9_]*)\s*[=:]\s*("[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+)/gi,
    "$1=[masqué]",
  ],
];

/** Masque jetons, clés privées et valeurs de variables sensibles. */
export function maskSecrets(text) {
  let out = String(text ?? "");
  for (const [re, repl] of SECRET_PATTERNS) out = out.replace(re, repl);
  return out;
}

/** Masque les secrets puis, si le texte est trop long, garde le début (1/4) et la fin (3/4) avec un marqueur. */
export function clipLog(text, maxChars = 4000) {
  const clean = maskSecrets(text);
  if (clean.length <= maxChars) return clean;
  const head = Math.floor(maxChars / 4);
  const tail = maxChars - head;
  const omitted = clean.length - head - tail;
  return `${clean.slice(0, head)}\n[… ${omitted} caractères omis …]\n${clean.slice(clean.length - tail)}`;
}

const lockOf = (files) => {
  if (files.includes("package-lock.json")) return "npm-ci";
  if (files.includes("pnpm-lock.yaml")) return "pnpm";
  if (files.includes("yarn.lock")) return "yarn";
  if (files.some((f) => f.startsWith("bun.lock"))) return "bun";
  return "npm";
};

const asOverride = (v) => (typeof v === "string" && v.trim() ? v.trim() : "");

/**
 * Déduit les commandes à lancer dans le worktree : surcharge > détection.
 * `{port}` est remplacé par `port` s'il est fourni.
 */
export function detectCommands({ pkg = null, files = [], staticServerPath, overrides = {}, port } = {}) {
  const notes = [];
  const source = { install: "aucun", build: "aucun", start: "detecte" };
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const scripts = pkg?.scripts ?? {};
  const lock = lockOf(files);
  const pm = lock === "npm-ci" ? "npm" : lock;

  let kind;
  if (pkg && "next" in deps) kind = "next";
  else if (pkg && "astro" in deps) kind = "astro";
  else if (pkg && "vite" in deps) kind = "vite";
  else if (pkg && typeof scripts.start === "string" && scripts.start.trim()) kind = "node";
  else kind = "static";
  notes.push(
    {
      next: "Next.js détecté.",
      astro: "Astro détecté.",
      vite: "Vite détecté.",
      node: "Application Node détectée (script « start » du package.json).",
      static: pkg
        ? "Site statique : le package.json n'a pas de script « start »."
        : "Site statique : aucun package.json de démarrage.",
    }[kind],
  );

  // installation
  let install = null;
  if (asOverride(overrides.install)) {
    install = asOverride(overrides.install);
    source.install = "parametre";
  } else if (pkg) {
    install = {
      "npm-ci": "npm ci --no-audit --no-fund",
      npm: "npm install --no-audit --no-fund",
      pnpm: "pnpm install --frozen-lockfile",
      yarn: "yarn install --frozen-lockfile",
      bun: "bun install --frozen-lockfile",
    }[lock];
    source.install = "detecte";
    if (lock === "npm") notes.push("Aucun fichier de verrouillage : installation par « npm install ».");
  } else {
    notes.push("Aucun package.json : pas d'installation.");
  }

  // construction
  let build = null;
  if (asOverride(overrides.build)) {
    build = asOverride(overrides.build);
    source.build = "parametre";
  } else if (typeof scripts.build === "string" && scripts.build.trim()) {
    build = pm === "yarn" ? "yarn build" : `${pm} run build`;
    source.build = "detecte";
  } else {
    notes.push("Pas de script « build » : aucune construction.");
  }

  // démarrage
  let start;
  // Adresse de boucle locale sur laquelle le serveur écoute et où le test de fumée le sonde.
  let host = "127.0.0.1";
  const startOverride = asOverride(overrides.start);
  if (startOverride) {
    start = startOverride;
    source.start = "parametre";
    if (!start.includes("{port}")) {
      notes.push("La commande de démarrage ne contient pas {port} : le port est transmis via PORT.");
    }
  } else if (kind === "next") {
    // « localhost » et non 127.0.0.1 : Next.js construit `request.nextUrl` sur « localhost ». Lancé avec -H 127.0.0.1, une
    // réécriture du proxy (ex. « / » → « /fr ») vise alors un autre hôte, part comme une requête externe et revient en boucle de 308.
    // Sous Linux, « localhost » désigne d'abord ::1 : startServer sonde les adresses réelles de localhost (loopbackUrls).
    host = "localhost";
    start = "npx next start -H localhost -p {port}";
    if (scripts.start && scripts.start.trim() !== "next start") {
      notes.push(
        "Le script « start » diffère de « next start » : le démarrage est tout de même forcé sur localhost avec le port imposé.",
      );
    }
  } else if (kind === "vite") {
    start = "npx vite preview --host 127.0.0.1 --port {port} --strictPort";
  } else if (kind === "astro") {
    start = "npx astro preview --host 127.0.0.1 --port {port}";
  } else if (kind === "node") {
    start = "npm start";
    notes.push("Le port est transmis par les variables PORT et HOST.");
  } else {
    if (!staticServerPath) throw new Error("detectCommands : staticServerPath est requis pour un site statique");
    start = `node "${staticServerPath}" auto {port}`;
  }

  if (port !== undefined && port !== null) {
    const p = String(port);
    start = start.replaceAll("{port}", p);
    if (install) install = install.replaceAll("{port}", p);
    if (build) build = build.replaceAll("{port}", p);
  }
  const declared = typeof pkg?.packageManager === "string" ? /^(npm|pnpm|yarn|bun)@(\d+\.\d+\.\d+)(?:\+[^\s]+)?$/.exec(pkg.packageManager) : null;
  const packageManager = pkg && !asOverride(overrides.install) ? { name: pm, version: declared?.[1] === pm ? declared[2] : null } : null;
  return { kind, install, build, start, host, source, notes, packageManager };
}

/** Verifie le gestionnaire avant toute installation ; les commandes imposees restent sous le controle de l'operateur. */
export async function checkPackageManager(requirement, options = {}) {
  if (!requirement) return { ok: true };
  const { run = runStep, ...stepOptions } = options;
  const command = `${requirement.name} --version`;
  const step = await run("gestionnaire de paquets", command, { ...stepOptions, timeoutMs: 30_000, logMaxChars: 1000 });
  if (!step.ok) return { ...step, logExcerpt: `Gestionnaire ${requirement.name} indisponible. Reconstruisez l'image du superviseur avec cet outil avant de relancer.\n${step.logExcerpt ?? ""}` };
  const found = String(step.logExcerpt ?? "").trim().split(/\s+/).at(-1);
  if (requirement.version && found !== requirement.version) {
    return { ...step, ok: false, logExcerpt: `Version ${requirement.name} incompatible : ${found}, attendue ${requirement.version} (packageManager du depot).` };
  }
  return step;
}

const ENV_ALLOW = new Set([
  "PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "COMSPEC", "PATHEXT",
  "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "SHELL", "NPM_CONFIG_CACHE", "NPM_CONFIG_REGISTRY",
]);
const ENV_FORBIDDEN = /TOKEN|SECRET|PASSWORD|API_KEY|KEY/i;

/**
 * Environnement transmis aux commandes du site : liste blanche tirée de `base`, valeurs imposées, puis `extra` (de confiance).
 * NODE_ENV et VERCEL_ENV=production sont imposés pour tester le contenu publiable (robots, brouillons).
 * Pour l'installation, passer `extra: { NODE_ENV: "development", VERCEL_ENV: "development" }`
 * (sinon les devDependencies ne sont pas installées).
 */
export function previewEnv({ port, base = process.env, extra = {}, home = null, packageManager = null } = {}) {
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || value === null) continue;
    if (!ENV_ALLOW.has(name.toUpperCase()) || ENV_FORBIDDEN.test(name)) continue;
    env[name] = String(value);
  }
  if (home) {
    // HOME jetable : le code du site (installation, scripts) ne voit ni ~/.ssh, ni ~/.config/gh, ni ~/.npmrc, ni ~/.claude.
    // Le cache npm reste celui du compte réel (npm_config_cache) pour ne pas tout retélécharger à chaque passage.
    const realHome = base.HOME ?? base.USERPROFILE ?? "";
    const cache =
      base.npm_config_cache ??
      base.NPM_CONFIG_CACHE ??
      (process.platform === "win32" && base.LOCALAPPDATA ? join(base.LOCALAPPDATA, "npm-cache") : realHome ? join(realHome, ".npm") : null);
    for (const k of Object.keys(env)) if (k.toUpperCase() === "NPM_CONFIG_CACHE") delete env[k];
    if (cache) {
      env.npm_config_cache = cache;
      // pnpm stocke sinon ses paquets dans HOME : un HOME jetable sur tmpfs peut saturer pendant l'installation.
      if (packageManager === "pnpm") env.npm_config_store_dir = join(cache, "pnpm-store");
    }
    env.HOME = home;
    if (process.platform === "win32") env.USERPROFILE = home;
    else delete env.USERPROFILE;
  }
  Object.assign(env, {
    CI: "1",
    HOST: "127.0.0.1",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    ASTRO_TELEMETRY_DISABLED: "1",
  });
  return { ...env, ...extra };
}

// ───────────────────────── processus ─────────────────────────

const liveChildren = new Set();

/** PID des processus lancés par ce module et encore suivis. */
export function trackedPids() {
  return [...liveChildren];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

/** Arrête un processus et tout son arbre. Silencieux si déjà disparu ; lève si le PID est invalide (entier > 1 exigé). */
export async function stopProcessTree(pid, { graceMs = 3000 } = {}) {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error(`PID invalide : ${pid}`);
  try {
    if (IS_WINDOWS) {
      await new Promise((resolve) => {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
      });
      return;
    }
    let useGroup = true;
    try {
      process.kill(-pid, "SIGTERM");
    } catch (err) {
      if (err.code === "ESRCH") {
        useGroup = false;
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          /* déjà parti */
        }
      }
    }
    if (!useGroup) return;
    const deadline = Date.now() + graceMs;
    while (Date.now() < deadline && groupAlive(pid)) await sleep(50);
    if (groupAlive(pid)) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        /* déjà parti */
      }
    }
  } finally {
    liveChildren.delete(pid);
  }
}

/** Cesse de suivre un PID (ex. site volontairement laissé en marche) : stopAllTracked ne l'arrêtera plus. */
export function releasePid(pid) {
  liveChildren.delete(pid);
}

/** Arrête tout ce qui est encore suivi (appelé par l'orchestrateur sur SIGINT/SIGTERM/exit). */
export async function stopAllTracked() {
  const pids = trackedPids();
  await Promise.all(pids.map((pid) => stopProcessTree(pid).catch(() => {})));
}

/** Exécute une commande (par un shell) avec délai maximal ; ne lève jamais. */
export async function runStep(name, command, { cwd, env, timeoutMs, logMaxChars = 4000 } = {}) {
  const t0 = Date.now();
  let buffer = "";
  const append = (chunk) => {
    buffer += chunk.toString("utf8");
    if (buffer.length > BUFFER_KEEP_CHARS * 2) buffer = buffer.slice(-BUFFER_KEEP_CHARS);
  };
  const result = (extra) => ({
    name,
    command,
    ok: false,
    exitCode: null,
    signal: null,
    timedOut: false,
    durationMs: Date.now() - t0,
    logExcerpt: clipLog(buffer.slice(-BUFFER_KEEP_CHARS), logMaxChars),
    ...extra,
  });

  let child;
  try {
    child = spawn(command, { shell: true, cwd, env, windowsHide: true, detached: !IS_WINDOWS });
  } catch (err) {
    buffer = err.message;
    return result({});
  }
  const pid = child.pid;
  if (pid) liveChildren.add(pid);
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let timer = null;
    let exitTimer = null;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(exitTimer);
      if (pid) liveChildren.delete(pid);
      resolve(result({ timedOut, ...extra }));
    };
    child.once("error", (err) => {
      buffer += `${buffer ? "\n" : ""}${err.message}`;
      finish({});
    });
    child.once("exit", (code, signal) => {
      // des petits-enfants peuvent garder les tubes ouverts : on n'attend pas « close » indéfiniment
      exitTimer = setTimeout(() => finish({ ok: !timedOut && code === 0, exitCode: code, signal }), 1000);
    });
    child.once("close", (code, signal) => finish({ ok: !timedOut && code === 0, exitCode: code, signal }));
    if (timeoutMs && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        buffer += `\n[délai dépassé (${+(timeoutMs / 1000).toFixed(1)} s) : processus arrêté]`;
        if (pid) stopProcessTree(pid).catch(() => {});
      }, timeoutMs);
    }
  });
}

/**
 * Sonde `url` (ou chaque adresse d'une liste, dans l'ordre) jusqu'à obtenir un statut HTTP < 500.
 * → { ok, status, url: adresse qui a répondu | null, reason: "timeout"|"exited"|null }
 */
export async function waitForHttp(url, { timeoutMs = 60000, intervalMs = 400, isAlive } = {}) {
  const urls = Array.isArray(url) ? url : [url];
  const deadline = Date.now() + timeoutMs;
  const probe = (target) =>
    new Promise((resolve) => {
      const req = http.get(target, { timeout: 2000 }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => resolve(null));
    });
  for (;;) {
    if (isAlive && !isAlive()) return { ok: false, status: null, url: null, reason: "exited" };
    for (const target of urls) {
      const status = await probe(target);
      if (status !== null && status < 500) return { ok: true, status, url: target, reason: null };
    }
    if (Date.now() + intervalMs >= deadline) return { ok: false, status: null, url: null, reason: "timeout" };
    await sleep(intervalMs);
  }
}

function readTail(file, bytes = LOG_TAIL_BYTES) {
  let fd;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const isLoopback = (address) => address === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address);

/**
 * Adresses de sonde d'un serveur lancé sur `host`, boucle locale seulement. 127.0.0.1 pour tout hôte autre que « localhost » ;
 * pour « localhost », ses adresses réelles de boucle locale, dans l'ordre de la résolution (celui que suit le serveur pour écouter) :
 * sous Linux ::1 passe d'abord et `next start -H localhost` n'écoute que là, une sonde sur 127.0.0.1 serait refusée.
 */
export async function loopbackUrls(host, port, { lookup = (name) => dnsLookup(name, { all: true }) } = {}) {
  const fallback = [`http://127.0.0.1:${port}`];
  if (host !== "localhost") return fallback;
  let addresses = [];
  try {
    addresses = await lookup("localhost");
  } catch {
    return fallback;
  }
  const urls = (Array.isArray(addresses) ? addresses : [])
    .filter((a) => a && isLoopback(a.address))
    .map((a) => (a.family === 6 || a.address.includes(":") ? `http://[${a.address}]:${port}` : `http://${a.address}:${port}`));
  return urls.length ? [...new Set(urls)] : fallback;
}

/** Lance le serveur du site et attend qu'il réponde sur `host` (boucle locale : 127.0.0.1 ou localhost). Sa sortie va dans `logFile`. */
export async function startServer(
  command,
  { cwd, env, port, host = "127.0.0.1", logFile, readyPath = "/", readyTimeoutMs = 60000, logMaxChars = 4000, detach = false, readyGraceMs = 700, lookup } = {},
) {
  const t0 = Date.now();
  const candidates = await loopbackUrls(host, port, lookup ? { lookup } : {});
  let url = candidates[0];
  const noop = async () => {};
  const fail = (error, pid = null, stop = noop) => ({
    ok: false,
    pid,
    port,
    url,
    durationMs: Date.now() - t0,
    logExcerpt: clipLog(readTail(logFile), logMaxChars),
    error,
    stop,
  });
  if (FETCH_BLOCKED_PORTS.has(port)) return fail(`Port ${port} interdit par Fetch : choisissez un autre port de prévisualisation.`);

  let fd;
  let child;
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    fd = openSync(logFile, "a");
    child = spawn(command, {
      shell: true,
      cwd,
      env,
      windowsHide: true,
      detached: !IS_WINDOWS,
      stdio: ["ignore", fd, fd],
    });
  } catch (err) {
    if (fd !== undefined) closeSync(fd);
    return fail(`lancement impossible : ${err.message}`);
  }
  closeSync(fd); // l'enfant a sa propre copie du descripteur
  const pid = child.pid;
  let exited = false;
  let exitCode = null;
  let spawnError = null;
  child.once("error", (err) => {
    spawnError = err;
    exited = true;
  });
  child.once("exit", (code) => {
    exited = true;
    exitCode = code;
    if (pid) liveChildren.delete(pid);
  });
  if (!pid) return fail(`lancement impossible : ${spawnError?.message ?? "pas de PID"}`);
  // Suivi jusqu'à la fin de l'orchestration, même détaché : l'appelant le libère (releasePid) quand il décide de le laisser en marche.
  liveChildren.add(pid);

  let stopping = null;
  const stop = () => {
    stopping ??= (async () => {
      if (!(exited && IS_WINDOWS)) await stopProcessTree(pid);
      liveChildren.delete(pid);
    })().catch(() => {});
    return stopping;
  };

  const ready = await waitForHttp(
    candidates.map((c) => `${c}${readyPath}`),
    {
      timeoutMs: readyTimeoutMs,
      intervalMs: 400,
      isAlive: () => !exited,
    },
  );
  if (ready.ok) url = candidates.find((c) => ready.url.startsWith(`${c}/`) || ready.url === c) ?? url;
  if (!ready.ok) {
    const error =
      ready.reason === "exited"
        ? `le serveur s'est arrêté (code ${exitCode ?? spawnError?.message ?? "inconnu"}) avant d'être prêt`
        : `délai dépassé (${+(readyTimeoutMs / 1000).toFixed(1)} s)`;
    await stop();
    return fail(error, pid, stop);
  }
  // Un autre processus peut déjà occuper le port (il répond alors à notre place) : le serveur lancé, lui, doit être resté vivant
  // après la première réponse HTTP (délai de grâce), sinon la « réponse » ne vient pas de lui.
  if (readyGraceMs > 0) await sleep(readyGraceMs);
  if (exited) {
    await stop();
    return fail(`le serveur s'est arrêté (code ${exitCode ?? spawnError?.message ?? "inconnu"}) juste après la première réponse : le port ${port} est probablement déjà occupé par un autre processus`, pid, stop);
  }
  if (detach) child.unref();
  return {
    ok: true,
    pid,
    port,
    url,
    durationMs: Date.now() - t0,
    logExcerpt: clipLog(readTail(logFile), logMaxChars),
    error: null,
    stop,
  };
}
