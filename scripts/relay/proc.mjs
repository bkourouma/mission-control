/**
 * Outils de processus partagés par le relais Claude et le suivi des PR : découpe d'une commande (« docker exec foo gh »),
 * exécution sans shell, arrêt d'un groupe de processus. Aucune dépendance.
 */
import { spawn } from "node:child_process";

/** « docker exec foo gh » → ["docker","exec","foo","gh"] (espaces ; guillemets simples/doubles acceptés). */
export function splitCommand(cmd) {
  const out = [];
  let cur = "";
  let quote = null;
  let started = false;
  for (const ch of String(cmd ?? "")) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) out.push(cur);
      cur = "";
      started = false;
    } else {
      cur += ch;
    }
  }
  if (started || cur) out.push(cur);
  return out;
}

/** Lance une commande (sans shell). Ne rejette jamais : { code, stdout, stderr } (code -1 : introuvable, -2 : délai dépassé). */
export function exec(parts, args, { cwd, input, env = process.env, timeoutMs = 180_000 } = {}) {
  const [exe, ...pre] = parts;
  return new Promise((resolveP) => {
    let out = "";
    let err = "";
    let timedOut = false;
    const child = spawn(exe, [...pre, ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    child.stdout.setEncoding("utf8").on("data", (d) => out.length < 5e6 && (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => err.length < 5e6 && (err += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolveP({ code: -1, stdout: out, stderr: e.code === "ENOENT" ? `commande introuvable : ${exe}` : String(e.message) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveP({ code: timedOut ? -2 : (code ?? -1), stdout: out, stderr: timedOut ? `délai dépassé (${timeoutMs / 1000} s)` : err });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}

/** Arrête un processus ET ses sous-processus (npm test…) : tout le groupe de processus (Linux), sinon le processus seul. */
export function killTree(child, signal = "SIGTERM") {
  try {
    if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    /* déjà terminé */
  }
}

/** Message d'erreur court et sans secret. */
export function shortError(raw, ...secrets) {
  let s = String(raw ?? "").trim().split("\n").filter(Boolean).slice(-1)[0] ?? "échec";
  for (const secret of secrets) if (secret) s = s.split(secret).join("***");
  return s.slice(0, 300);
}

export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
