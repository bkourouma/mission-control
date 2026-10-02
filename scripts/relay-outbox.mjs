#!/usr/bin/env node
/**
 * Relais d'envoi WhatsApp : le dashboard met les alertes en file d'attente, ce script les envoie via OpenClaw.
 *
 *   GET  {DASHBOARD_URL}/api/ingest/outbox → {"messages":[{"id","to":"+224…","text"}]}  (10 max, plus anciens d'abord)
 *   pour chaque message : <OPENCLAW_CMD> message send --channel whatsapp --target <to> --message <text> --json
 *   POST {DASHBOARD_URL}/api/ingest/outbox → {"id","ok":true} ou {"id","ok":false,"error":"…"}
 *
 * Variables d'environnement :
 *   DASHBOARD_URL  adresse du dashboard (défaut http://127.0.0.1:3200)
 *   INGEST_TOKEN   jeton du webhook (obligatoire, jamais affiché)
 *   OPENCLAW_CMD   commande openclaw (défaut « openclaw » ; ex. « docker exec openclaw-openclaw-gateway-1 openclaw »)
 *
 * Option : --dry-run (liste les messages en attente sans envoyer ni acquitter).
 * Code de sortie : 0 = rien à faire, ou messages traités (un échec d'envoi acquitté ok:false n'est pas une erreur du relais —
 * le dashboard décide de la suite) ; 1 = dashboard injoignable ou acquittement impossible ; 2 = mauvais usage.
 * Aucun message → aucune sortie. Node >= 20, aucune dépendance, appels sans shell (execFile).
 */
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "http://127.0.0.1:3200";
const SEND_TIMEOUT_MS = 60_000;
const HTTP_TIMEOUT_MS = 30_000;

// ───────────────────────── logique pure ─────────────────────────

/** « docker exec foo openclaw » → ["docker","exec","foo","openclaw"] (espaces ; guillemets simples/doubles acceptés). */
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

/** Arguments de `openclaw` pour un envoi : le texte reste UN seul argument. */
export function buildSendArgs(to, text) {
  return ["message", "send", "--channel", "whatsapp", "--target", to, "--message", text, "--json"];
}

/** Un message de la file est-il exploitable ? Renvoie un motif d'échec, ou null si tout va bien. */
export function validateMessage(m) {
  if (!m || typeof m.id !== "string" || !m.id) return "message sans identifiant";
  if (typeof m.to !== "string" || !m.to.trim() || m.to.startsWith("-")) return "destinataire invalide";
  if (typeof m.text !== "string" || !m.text.trim()) return "texte vide";
  return null;
}

/** Message d'erreur court et sans secret pour l'acquittement. */
export function shortError(raw, secret) {
  let s = String(raw ?? "").trim().split("\n").filter(Boolean).slice(-1)[0] ?? "échec de l'envoi";
  if (secret) s = s.split(secret).join("***");
  return s.slice(0, 300);
}

export function parseArgs(argv) {
  const opts = { dryRun: false };
  for (const a of argv) {
    if (a === "--dry-run") opts.dryRun = true;
    else return { error: `Option inconnue : ${a} (option : --dry-run).` };
  }
  return opts;
}

// ───────────────────────── entrées / sorties ─────────────────────────

/** Lance openclaw (sans shell). Résout { ok, error }. */
function sendWithOpenClaw(cmdParts, to, text) {
  const [exe, ...pre] = cmdParts;
  return new Promise((resolveP) => {
    execFile(exe, [...pre, ...buildSendArgs(to, text)], { timeout: SEND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolveP({ ok: true });
      if (err.code === "ENOENT") return resolveP({ ok: false, error: `commande introuvable : ${exe}` });
      if (err.killed || err.signal) return resolveP({ ok: false, error: `délai dépassé (${SEND_TIMEOUT_MS / 1000} s)` });
      resolveP({ ok: false, error: String(stderr || stdout || err.message || "").trim() || `code de sortie ${err.code}` });
    });
  });
}

async function dashboardFetch(base, token, method, body) {
  let res;
  try {
    res = await fetch(`${base}/api/ingest/outbox`, {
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

/** Point d'entrée testable : renvoie le code de sortie. */
export async function main({ argv = process.argv.slice(2), env = process.env, log = console.log, logError = console.error } = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    logError(opts.error);
    return 2;
  }
  const token = (env.INGEST_TOKEN ?? "").trim();
  if (!token) {
    logError("INGEST_TOKEN manquant : définis la variable d'environnement INGEST_TOKEN (jeton du webhook du dashboard).");
    return 2;
  }
  const base = (env.DASHBOARD_URL || DEFAULT_URL).replace(/\/+$/, "");
  const cmdParts = splitCommand(env.OPENCLAW_CMD || "openclaw");
  if (cmdParts.length === 0) {
    logError("OPENCLAW_CMD est vide.");
    return 2;
  }

  let messages;
  try {
    const data = await dashboardFetch(base, token, "GET");
    messages = Array.isArray(data?.messages) ? data.messages : [];
  } catch (e) {
    logError(shortError(e.message, token));
    return 1;
  }
  if (messages.length === 0) return 0; // rien à faire : silence

  if (opts.dryRun) {
    for (const m of messages) log(`[dry-run] ${m?.id ?? "?"} → ${m?.to ?? "?"} : ${String(m?.text ?? "").replace(/\s+/g, " ").slice(0, 200)}`);
    log(`Bilan (dry-run) : ${messages.length} message(s) en attente ; rien envoyé ni acquitté.`);
    return 0;
  }

  let sent = 0;
  let failed = 0;
  let ackErrors = 0;
  for (const m of messages) {
    const invalid = validateMessage(m);
    let result;
    if (invalid) {
      if (!m || typeof m.id !== "string" || !m.id) {
        failed++;
        logError(`message ignoré : ${invalid}`);
        continue; // pas d'identifiant : impossible d'acquitter
      }
      result = { ok: false, error: invalid };
    } else {
      result = await sendWithOpenClaw(cmdParts, m.to, m.text);
    }
    if (result.ok) sent++;
    else failed++;
    const error = result.ok ? undefined : shortError(result.error, token);
    log(`${m.id} → ${m.to} : ${result.ok ? "envoyé" : `échec (${error})`}`);
    try {
      await dashboardFetch(base, token, "POST", result.ok ? { id: m.id, ok: true } : { id: m.id, ok: false, error });
    } catch (e) {
      ackErrors++;
      logError(`${m.id} : acquittement impossible (${shortError(e.message, token)})`);
    }
  }
  log(`Bilan : ${sent} envoyé(s), ${failed} en échec${ackErrors ? `, ${ackErrors} acquittement(s) perdu(s)` : ""}.`);
  return ackErrors ? 1 : 0;
}

// N'exécute main() que lancé en ligne de commande (pas à l'import par les tests).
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
