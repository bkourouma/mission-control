#!/usr/bin/env node
/**
 * Intégration et prévisualisation d'un site hors production, pour UN dépôt :
 *   1. branche d'intégration (claude/integration par défaut) recréée depuis la branche par défaut à jour ;
 *   2. fusion, dans l'ordre donné, des branches de PR (un conflit est annulé, noté, et les autres continuent) ;
 *   3. installation, construction et démarrage dans un worktree isolé (127.0.0.1, port libre de MC_PREVIEW_PORT_RANGE) ;
 *   4. test de fumée SEO, comparé à la branche par défaut (avant/après) quand c'est possible ;
 *   5. poussée de la seule branche d'intégration (jamais la branche par défaut), arrêt du site, nettoyage ;
 *   6. résultat JSON (sortie standard + fichier) avec verdict READY_TO_MERGE | NEEDS_FIX | FAILED et résumé Markdown.
 *
 * Contrat complet (options, variables d'environnement, format JSON, garde-fous) : docs/superviseur/integration.md.
 * Node >= 20, aucune dépendance. Appelable par le relais (scripts/relay-claude.mjs) ou à la main.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  USAGE,
  assertWritableBranch,
  computeVerdict,
  parseArgs,
  renderMarkdown,
  resolveIntegrationBranch,
  sanitizePrBranches,
  siteOriginFromRemote,
  slugify,
  timeoutsFromEnv,
} from "./core.mjs";
import { addWorktree, changedFiles, createGit, detectDefaultBranch, fetchBranch, headSha, mergeBranch, pushIntegration, remoteSha, removeWorktree } from "./git.mjs";
import { DEFAULT_PORT_RANGE, checkPackageManager, detectCommands, isPortFree, maskSecrets, parsePortRange, pickFreePort, previewEnv, releasePid, runStep, startServer, stopAllTracked } from "./preview.mjs";
import { DEFAULT_BUDGET_MS, compareSmoke, deducePages, runSmoke, targetsToRecheck } from "./smoke.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const STATIC_SERVER = join(HERE, "static-server.mjs");
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/** Étape non exécutée (rien à faire) : même forme qu'une étape exécutée. */
const skipped = (name, why) => ({ name, command: null, ok: true, skipped: true, durationMs: 0, logExcerpt: why });

function readPackage(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  } catch {
    return null;
  }
}

/** Temps minimal pour redémarrer le site et reprendre le relevé sans dépasser la marge du relais (5 min après le plafond global). */
const SECOND_PASS_MIN_MS = 60_000;

/** Second passage utile (des cibles n'ont pas été vérifiées) et possible dans le temps restant. */
export const needsSecondPass = (comparison, remainingMs) =>
  remainingMs > SECOND_PASS_MIN_MS && (comparison?.uncheckedNew?.length ?? 0) + (comparison?.uncheckedKnown?.length ?? 0) > 0;

/**
 * Installe, construit, démarre le site d'un worktree, lance le test de fumée, puis arrête le site (sauf `keep`).
 * `built` : worktree déjà installé et construit, à redémarrer seulement ; `previous` : relevé à compléter (voir runSmoke).
 * Ne lève jamais : les échecs sont décrits dans le résultat.
 */
async function previewSite({ dir, label, opts, timeouts, remaining, pages, port, logDir, keep, notes, log, homeDir, checkAbort, siteOrigin, priorityTargets = [], previous = null, built = false }) {
  const out = { label, steps: { install: null, build: null, start: null }, detection: null, smoke: null, server: null, port };
  const pkg = readPackage(dir);
  const files = readdirSync(dir);
  const det = detectCommands({
    pkg,
    files,
    staticServerPath: STATIC_SERVER,
    overrides: { install: opts.installCommand, build: opts.buildCommand, start: opts.startCommand },
    port,
  });
  out.detection = { kind: det.kind, source: det.source, notes: det.notes };
  // HOME jetable (homeDir) : le code du dépôt ne voit pas les identifiants du compte ; le cache npm est conservé (npm_config_cache).
  const env = previewEnv({ port, home: homeDir, packageManager: det.packageManager?.name });
  // L'installation doit inclure les dépendances de développement (outils de build) : NODE_ENV=production seulement pour la construction et le démarrage.
  const installEnv = previewEnv({ port, home: homeDir, packageManager: det.packageManager?.name, extra: { NODE_ENV: "development", VERCEL_ENV: "development" } });
  const clamp = (ms) => Math.max(5000, Math.min(ms, remaining()));
  const names = { install: "installation", build: "construction", start: "démarrage" };

  const managerCheck = built ? { ok: true } : await checkPackageManager(det.packageManager, { cwd: dir, env: installEnv });
  if (!managerCheck.ok) {
    out.steps.install = { ...managerCheck, name: names.install, command: det.install, source: det.source.install };
    return out;
  }

  for (const key of built ? [] : ["install", "build"]) {
    checkAbort();
    const cmd = det[key];
    if (!cmd) {
      out.steps[key] = skipped(names[key], "aucune commande");
      continue;
    }
    if (remaining() <= 0) {
      out.steps[key] = { name: names[key], command: cmd, ok: false, timedOut: true, durationMs: 0, logExcerpt: "Délai global dépassé avant cette étape." };
      return out;
    }
    log(`[${label}] ${names[key]} : ${maskSecrets(cmd)}`);
    const step = await runStep(names[key], cmd, { cwd: dir, env: key === "install" ? installEnv : env, timeoutMs: clamp(key === "install" ? timeouts.installMs : timeouts.buildMs), logMaxChars: timeouts.logChars });
    out.steps[key] = { ...step, source: det.source[key] };
    if (!step.ok) return out;
  }

  checkAbort();
  log(`[${label}] démarrage sur ${det.host}:${port} : ${maskSecrets(det.start)}`);
  const server = await startServer(det.start, {
    cwd: dir,
    env,
    port,
    host: det.host,
    logFile: join(logDir, `${label}-site.log`),
    readyTimeoutMs: clamp(timeouts.startMs),
    logMaxChars: timeouts.logChars,
    detach: keep,
  });
  out.steps.start = {
    name: names.start,
    command: det.start,
    ok: server.ok,
    exitCode: server.ok ? 0 : null,
    timedOut: !server.ok && /délai/.test(server.error ?? ""),
    durationMs: server.durationMs,
    logExcerpt: server.ok ? server.logExcerpt : `${server.error ?? ""}\n${server.logExcerpt ?? ""}`.trim(),
    source: det.source.start,
  };
  if (!server.ok) {
    await server.stop();
    return out;
  }
  out.server = server;
  try {
    log(`[${label}] test de fumée : ${pages.join(" ")}`);
    out.smoke = await runSmoke({ baseUrl: server.url, pages, siteOrigin, priorityTargets, previous, timeoutMs: timeouts.pageMs, budgetMs: clamp(DEFAULT_BUDGET_MS) });
  } catch (e) {
    notes.push(`Test de fumée (${label}) impossible : ${e.message}`);
  }
  if (!keep || label !== "integration") {
    await server.stop();
    out.server = null;
  }
  return out;
}

/** Masque, en place, toutes les chaînes d'un objet JSON (résultat final). */
function maskDeep(v) {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = typeof v[i] === "string" ? maskSecrets(v[i]) : (maskDeep(v[i]), v[i]);
  } else if (v && typeof v === "object") {
    for (const k of Object.keys(v)) v[k] = typeof v[k] === "string" ? maskSecrets(v[k]) : (maskDeep(v[k]), v[k]);
  }
  return v;
}

/**
 * Exécute une intégration complète. `opts` vient de parseArgs ; `deps.log` reçoit les journaux (défaut : erreur standard).
 * Renvoie toujours un résultat (verdict FAILED en cas d'exception) ; n'arrête que les processus qu'elle a lancés.
 */
export async function runIntegration(opts, { log: logIn = (m) => process.stderr.write(`${m}\n`), env = process.env, signal = null } = {}) {
  // Tout ce qui est journalisé est masqué (commandes, erreurs) avant d'atteindre la sortie.
  const log = (m) => logIn(maskSecrets(m));
  const t0 = Date.now();
  /** Arrêt coopératif : un signal reçu (voir installSignalHandlers) interrompt à la prochaine étape ; le `finally` nettoie et le JSON est écrit. */
  const checkAbort = () => {
    if (signal?.aborted) throw new Error(`Interrompu${signal.reason?.message ? ` (${signal.reason.message})` : ""} : worktrees nettoyés, rien de plus n'est poussé.`);
  };
  const timeouts = timeoutsFromEnv(env);
  const deadline = t0 + timeouts.totalMs;
  const remaining = () => deadline - Date.now();
  const notes = [];
  const cleanups = [];
  const git = createGit({ gitCmd: env.GIT_CMD || "git", env, log: () => {} });
  const repoDir = resolve(opts.repoDir);
  const remote = opts.remote ?? "origin";

  const result = {
    version: 1,
    startedAt: new Date(t0).toISOString(),
    finishedAt: null,
    durationMs: 0,
    repoDir,
    remote,
    defaultBranch: null,
    defaultSha: null,
    integrationBranch: null,
    integrationSha: null,
    branches: [],
    conflicts: [],
    detection: null,
    pages: [],
    siteOrigin: null,
    previewPort: null,
    steps: { install: null, build: null, start: null },
    smoke: null,
    baseline: { ran: false, note: null, steps: null, smoke: null },
    comparison: null,
    push: { done: false, reason: null, branch: null },
    preview: null,
    verdict: "FAILED",
    reasons: [],
    notes,
    summaryMarkdown: "",
    resultFile: null,
  };

  const workRoot = resolve(opts.workRoot || env.MC_INTEGRATION_WORK_ROOT || join(tmpdir(), "mc-integration"));
  const workDir = join(workRoot, `${slugify(repoDir)}-${stamp()}`);
  const logDir = join(workDir, "logs");
  mkdirSync(logDir, { recursive: true });
  const outFile = opts.out ? resolve(opts.out) : join(workDir, "resultat-integration.json");
  result.resultFile = outFile;
  // HOME jetable des commandes du site (installation, construction, démarrage), supprimé à la fin sauf avec --keep-running.
  const homeDir = join(workDir, "home");
  mkdirSync(homeDir, { recursive: true });

  let keepWorktree = false;
  let fatalError = null;
  let smokeCmp = null;
  let pushError = null;
  try {
    if (!existsSync(repoDir) || !(await git(["rev-parse", "--git-dir"], { cwd: repoDir })).ok) throw new Error(`« ${repoDir} » n'est pas un dépôt git.`);
    const remoteUrl = await git(["remote", "get-url", remote], { cwd: repoDir });
    result.siteOrigin = opts.siteOrigin ?? siteOriginFromRemote(remoteUrl.stdout);
    const defaultBranch = await detectDefaultBranch(git, repoDir, remote, opts.defaultBranch);
    result.defaultBranch = defaultBranch;
    const integrationBranch = resolveIntegrationBranch(opts.integrationBranch, defaultBranch);
    result.integrationBranch = integrationBranch;
    assertWritableBranch(integrationBranch, defaultBranch);
    // Empreinte attendue du --force-with-lease : lue ICI, avant toute fusion. Si quelqu'un pousse sur la branche d'intégration
    // pendant le passage (long : installation, construction), la poussée finale est refusée au lieu d'écraser son travail.
    const leaseSha = await remoteSha(git, repoDir, remote, integrationBranch);
    checkAbort();

    // 1. Branche par défaut à jour, puis worktree d'intégration (HEAD détaché : aucune branche locale, aucune écriture sur la défaut).
    const defaultSha = await fetchBranch(git, repoDir, remote, defaultBranch);
    if (!defaultSha) throw new Error(`Impossible de récupérer « ${remote}/${defaultBranch} ».`);
    result.defaultSha = defaultSha;
    const integDir = join(workDir, "integration");
    await addWorktree(git, repoDir, integDir, `refs/remotes/${remote}/${defaultBranch}`);
    cleanups.push(() => (keepWorktree ? null : removeWorktree(git, repoDir, integDir)));

    // 2. Fusions dans l'ordre donné.
    const { accepted, rejected } = sanitizePrBranches(opts.branches, { defaultBranch, integrationBranch });
    for (const r of rejected) result.branches.push({ name: r.name, status: "erreur", detail: `refusée : ${r.reason}` });
    for (const name of accepted) {
      checkAbort();
      const sha = await fetchBranch(git, repoDir, remote, name);
      if (!sha) {
        result.branches.push({ name, status: "introuvable", detail: `absente de « ${remote} »` });
        continue;
      }
      const m = await mergeBranch(git, integDir, remote, name);
      result.branches.push({ name, status: m.status, detail: m.detail, sha: m.sha ?? sha });
      if (m.status === "conflit") result.conflicts.push({ branch: name, files: m.files ?? [] });
      log(`fusion ${name} : ${m.status}`);
    }
    result.integrationSha = await headSha(git, integDir);
    const integrated = result.branches.filter((b) => b.status === "integree");

    if (integrated.length > 0) {
      // 3. Pages du test de fumée.
      const changed = await changedFiles(git, integDir, `refs/remotes/${remote}/${defaultBranch}`, "HEAD");
      const wanted = opts.pages.length ? opts.pages : ["/", ...deducePages(changed)];
      result.pages = [...new Set(wanted.map((p) => (p.startsWith("/") ? p : `/${p}`)))].slice(0, 20);
      if (!opts.pages.length && result.pages.length === 1) notes.push("Aucune page modifiée déductible : seule l'accueil est testée (--pages pour en ajouter).");

      // 4. Installation, construction, démarrage et test de fumée sur la branche d'intégration.
      const range = parsePortRange(opts.portRangeRaw ?? env.MC_PREVIEW_PORT_RANGE) ?? DEFAULT_PORT_RANGE;
      if (opts.previewPort !== null && opts.previewPort !== undefined) {
        // Port imposé : il doit appartenir à la plage dédiée ET être libre, sinon un autre service répondrait à la place du site.
        if (opts.previewPort < range.min || opts.previewPort > range.max) throw new Error(`Le port imposé ${opts.previewPort} est hors de la plage de prévisualisation ${range.min}-${range.max} (MC_PREVIEW_PORT_RANGE).`);
        if (!(await isPortFree(opts.previewPort))) throw new Error(`Le port imposé ${opts.previewPort} est déjà occupé sur 127.0.0.1 : choisir un autre port de la plage ${range.min}-${range.max}.`);
      }
      const port = opts.previewPort ?? (await pickFreePort(range));
      result.previewPort = port;
      checkAbort();
      const main = await previewSite({ dir: integDir, label: "integration", opts, timeouts, remaining, pages: result.pages, port, logDir, keep: opts.keepRunning, notes, log, homeDir, checkAbort, siteOrigin: result.siteOrigin });
      checkAbort();
      result.detection = main.detection;
      result.steps = main.steps;
      result.smoke = main.smoke;
      const mainOk = main.steps.start?.ok === true;
      if (main.server && opts.keepRunning) {
        keepWorktree = true;
        // Seulement maintenant le PID cesse d'être suivi : jusqu'ici une erreur ou un signal l'aurait arrêté.
        releasePid(main.server.pid);
        result.preview = { keptRunning: true, pid: main.server.pid, port: main.server.port, url: main.server.url, worktree: integDir, logFile: join(logDir, "integration-site.log") };
        writeFileSync(join(workDir, "preview.pid"), `${main.server.pid}\n`, "utf8");
        notes.push(`Site laissé en marche (PID ${main.server.pid}). Pour l'arrêter : kill ${main.server.pid} (Linux) ou taskkill /PID ${main.server.pid} /T /F (Windows).`);
      }

      // 5. Référence : la branche par défaut dans un second worktree (avant/après), si tout va bien.
      if (opts.noBaseline) result.baseline.note = "désactivée (--no-baseline)";
      else if (!mainOk || !main.smoke) result.baseline.note = "non lancée : la prévisualisation n'a pas abouti";
      else if (opts.keepRunning && opts.previewPort) result.baseline.note = "non lancée : port fixe déjà pris par le site laissé en marche";
      else {
        const baseDir = join(workDir, "baseline");
        try {
          await addWorktree(git, repoDir, baseDir, `refs/remotes/${remote}/${defaultBranch}`);
          cleanups.push(() => removeWorktree(git, repoDir, baseDir));
          const fixedFree = opts.previewPort && !opts.keepRunning && (await isPortFree(opts.previewPort));
          const basePort = fixedFree ? opts.previewPort : await pickFreePort(range);
          // Les cibles en erreur de la branche sont vérifiées d'abord sur la référence : déjà en erreur, elles ne sont pas dues aux PR.
          const priorityTargets = targetsToRecheck(main.smoke);
          const base = await previewSite({ dir: baseDir, label: "baseline", opts, timeouts, remaining, pages: result.pages, port: basePort, logDir, keep: false, notes, log, homeDir, checkAbort, siteOrigin: result.siteOrigin, priorityTargets });
          result.baseline = { ran: true, note: null, steps: base.steps, smoke: base.smoke };
          if (!base.smoke) result.baseline.note = "la branche par défaut n'a pas pu être démarrée : pas de comparaison";
        } catch (e) {
          result.baseline.note = `référence impossible : ${maskSecrets(e.message)}`;
        }
        checkAbort();
      }
      result.comparison = result.smoke ? compareSmoke(result.baseline.smoke, result.smoke) : null;
      // Les cibles nouvelles ne sont connues qu'une fois la référence relevée : si le temps a manqué, second passage de la branche, sans
      // reconstruction, qui commence par elles, puis reprend les cibles connues. Une cible nouvelle encore non vérifiée rend le contrôle incomplet.
      if (needsSecondPass(result.comparison, remaining())) {
        const { uncheckedNew, uncheckedKnown } = result.comparison;
        log(`[integration] ${uncheckedNew.length} cible(s) nouvelle(s) non vérifiée(s), ${uncheckedKnown.length} connue(s) : second passage`);
        const pass = { pages: result.pages, siteOrigin: result.siteOrigin, previous: main.smoke, priorityTargets: [...uncheckedNew, ...uncheckedKnown] };
        try {
          const again = main.server
            ? await runSmoke({ baseUrl: main.server.url, ...pass, timeoutMs: timeouts.pageMs, budgetMs: Math.max(5000, Math.min(DEFAULT_BUDGET_MS, remaining())) })
            : (await previewSite({ dir: integDir, label: "integration-second-passage", opts, timeouts, remaining, port: await pickFreePort(range), logDir, keep: false, notes, log, homeDir, checkAbort, built: true, ...pass })).smoke;
          if (again) {
            result.smoke = again;
            result.comparison = compareSmoke(result.baseline.smoke, again);
          } else notes.push("Second passage impossible : le site n'a pas redémarré.");
        } catch (e) {
          notes.push(`Second passage impossible : ${maskSecrets(e.message)}`);
        }
        checkAbort();
      }
      // Le relevé des cibles ne sert qu'à la comparaison : il alourdirait le résultat JSON.
      for (const smoke of [result.smoke, result.baseline.smoke]) if (smoke) delete smoke.targets;
      smokeCmp = result.comparison;

      // 6. Poussée de la seule branche d'intégration.
      checkAbort();
      if (opts.noPush) result.push = { done: false, reason: "--no-push", branch: integrationBranch };
      else if (!mainOk) result.push = { done: false, reason: "le site ne démarre pas : branche non poussée", branch: integrationBranch };
      else {
        const p = await pushIntegration(git, integDir, { remote, integrationBranch, defaultBranch, leaseSha });
        result.push = { done: p.ok, reason: p.ok ? null : `échec de la poussée : ${maskSecrets(p.detail)}`, branch: integrationBranch };
        if (!p.ok) pushError = maskSecrets(p.detail) || "refusée par le dépôt distant";
      }
    } else {
      result.push = { done: false, reason: "aucune branche intégrée", branch: integrationBranch };
    }
  } catch (e) {
    fatalError = e instanceof Error ? e.message : String(e);
    log(`erreur : ${maskSecrets(fatalError)}`);
  } finally {
    // Le site laissé en marche a déjà été libéré (releasePid) : tout le reste est arrêté, même après une erreur ou un signal.
    await stopAllTracked().catch(() => {});
    for (const c of cleanups.reverse()) {
      try {
        await c();
      } catch {
        /* nettoyage au mieux */
      }
    }
    if (!keepWorktree) {
      try {
        rmSync(homeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* sans gravité : dossier temporaire */
      }
    }
  }

  const verdict = computeVerdict({ fatalError, branches: result.branches, steps: result.steps, smoke: result.smoke, comparison: smokeCmp, pushError });
  result.verdict = verdict.verdict;
  result.reasons = verdict.reasons;
  // Rien de ce qui sort (JSON, Markdown) ne doit contenir de secret : erreurs git, adresses avec identifiants, jetons.
  result.reasons = result.reasons.map(maskSecrets);
  result.notes = notes.map(maskSecrets);
  if (result.push.reason) result.push.reason = maskSecrets(result.push.reason);
  for (const b of result.branches) if (b.detail) b.detail = maskSecrets(b.detail);
  if (result.baseline?.note) result.baseline.note = maskSecrets(result.baseline.note);
  maskDeep(result);
  result.finishedAt = new Date().toISOString();
  result.durationMs = Date.now() - t0;
  result.summaryMarkdown = renderMarkdown({ ...result, integrationBranch: result.integrationBranch ?? "claude/integration", defaultBranch: result.defaultBranch ?? "?" });
  try {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  } catch (e) {
    result.notes.push(maskSecrets(`Écriture du fichier de résultat impossible : ${e.message}`));
  }
  return result;
}

/**
 * Arrêt coopératif sur SIGINT/SIGTERM : on ne quitte PAS le processus tout de suite (le `finally` de runIntegration doit supprimer
 * les worktrees et écrire le JSON). Le signal interrompt `controller` ; les processus suivis sont arrêtés pour débloquer l'étape
 * en cours ; si l'orchestration n'a pas fini dans `forceExitMs`, sortie forcée. Renvoie `{ dispose }`.
 */
export function installSignalHandlers(controller, { forceExitMs = 30_000, exit = (code) => process.exit(code), proc = process } = {}) {
  let timer = null;
  const handlers = {};
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
    handlers[sig] = () => {
      if (controller.signal.aborted) return;
      proc.stderr?.write?.(`Signal ${sig} : arrêt coopératif (nettoyage des worktrees, écriture du résultat)…\n`);
      controller.abort(new Error(sig));
      stopAllTracked().catch(() => {});
      timer = setTimeout(() => exit(code), forceExitMs);
    };
    proc.on(sig, handlers[sig]);
  }
  return {
    dispose() {
      if (timer) clearTimeout(timer);
      for (const [sig, h] of Object.entries(handlers)) proc.off(sig, h);
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    process.stderr.write(`${opts.error}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const controller = new AbortController();
  const handlers = installSignalHandlers(controller);
  try {
    const result = await runIntegration(opts, { signal: controller.signal });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return controller.signal.aborted ? (controller.signal.reason?.message === "SIGINT" ? 130 : 143) : 0;
  } catch (e) {
    process.stderr.write(`Plantage inattendu : ${e instanceof Error ? maskSecrets(e.message) : e}\n`);
    return 1;
  } finally {
    handlers.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code));
}
