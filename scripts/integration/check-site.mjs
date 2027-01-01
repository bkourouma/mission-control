/** Recette Linux d'un site sans branche, push, secret ou deploiement. A executer dans l'image du superviseur. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizeSiteOrigin, siteOriginFromRemote } from "./core.mjs";
import { createGit } from "./git.mjs";
import { checkPackageManager, detectCommands, maskSecrets, pickFreePort, previewEnv, runStep, startServer, stopAllTracked } from "./preview.mjs";
import { runSmoke } from "./smoke.mjs";

/** Adresse publique d'après le dépôt distant du dossier ; null hors d'un dépôt connu (le sitemap sert alors de repère). */
async function detectSiteOrigin(dir) {
  try {
    return siteOriginFromRemote((await createGit()(["remote", "get-url", "origin"], { cwd: dir, timeoutMs: 10_000 })).stdout);
  } catch {
    return null;
  }
}

export async function checkSite({ dir, out, pages = ["/"], installCommand = null, siteOrigin = null }) {
  const result = { startedAt: new Date().toISOString(), node: process.version, steps: {}, smoke: null, ok: false };
  let server;
  const home = mkdtempSync(join(tmpdir(), "mc-site-home-"));
  try {
    const port = await pickFreePort();
    const files = readdirSync(dir);
    const pkg = files.includes("package.json") ? JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) : null;
    const det = detectCommands({ pkg, files, port, staticServerPath: fileURLToPath(new URL("./static-server.mjs", import.meta.url)), overrides: { install: installCommand } });
    result.detection = { ...det, packageManagerDeclared: pkg?.packageManager ?? null };
    const env = previewEnv({ port, home, packageManager: det.packageManager?.name, extra: { NODE_OPTIONS: "--max-old-space-size=4096" } });
    const installEnv = { ...env, NODE_ENV: "development", VERCEL_ENV: "development", npm_config_maxsockets: "2", npm_config_fetch_retries: "3", npm_config_fetch_timeout: "120000" };
    result.steps.manager = await checkPackageManager(det.packageManager, { cwd: dir, env: installEnv });
    if (!result.steps.manager.ok) return result;
    for (const [key, command] of [["install", det.install], ["build", det.build]]) {
      if (!command) continue;
      process.stderr.write(`[check-site] ${key} : ${maskSecrets(command)}\n`);
      result.steps[key] = await runStep(key, command, { cwd: dir, env: key === "install" ? installEnv : env, timeoutMs: 10 * 60_000, logMaxChars: 6000 });
      if (!result.steps[key].ok) return result;
    }
    process.stderr.write(`[check-site] start : ${maskSecrets(det.start)}\n`);
    server = await startServer(det.start, { cwd: dir, env, port, host: det.host, logFile: `${dirname(out)}/${out.split(/[\\/]/).at(-1)}-server.log`, readyTimeoutMs: 60_000 });
    result.steps.start = { ok: server.ok, error: server.error ?? null, command: det.start };
    if (!server.ok) return result;
    result.smoke = await runSmoke({ baseUrl: server.url, pages, siteOrigin: siteOrigin ?? (await detectSiteOrigin(dir)), timeoutMs: 10_000 });
    result.ok = result.smoke?.errors === 0;
    return result;
  } catch (err) {
    result.error = maskSecrets(err instanceof Error ? err.message : String(err));
    return result;
  } finally {
    await server?.stop();
    await stopAllTracked();
    rmSync(home, { recursive: true, force: true });
    result.finishedAt = new Date().toISOString();
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, maskSecrets(JSON.stringify(result, null, 2)) + "\n");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const get = (name, fallback) => { const index = args.indexOf(name); return index < 0 ? fallback : args[index + 1]; };
  const dir = resolve(get("--dir", "."));
  const out = resolve(get("--out", "/tmp/mc-site-result.json"));
  const siteOrigin = args.includes("--site-origin") ? normalizeSiteOrigin(get("--site-origin", "")) : null;
  if (args.includes("--site-origin") && !siteOrigin) {
    process.stderr.write("--site-origin : adresse publique du site attendue (ex. https://exemple.fr).\n");
    process.exit(2);
  }
  const result = await checkSite({ dir, out, pages: get("--pages", "/").split(","), installCommand: get("--install-command", null), siteOrigin });
  process.stdout.write(JSON.stringify({ ok: result.ok, out, failedStep: Object.entries(result.steps).find(([, step]) => !step.ok)?.[0] ?? null }) + "\n");
  process.exitCode = result.ok ? 0 : 1;
}
