#!/usr/bin/env node
/**
 * Journal d'accès nginx → passages des robots (Mission Control, écran « Robots »).
 *
 * Lit sur l'entrée standard des lignes de journal d'accès nginx au format « combined », garde celles dont l'agent utilisateur
 * ressemble à un robot connu (filtre léger : le classement définitif se fait côté serveur), les pré-agrège par
 * (jour, agent, chemin, statut) puis les envoie par lots à `${MC_URL}/api/ingest/seo-bots`.
 * Rien d'autre ne quitte la machine : ni adresse IP, ni paramètres d'URL, ni référent, ni date plus fine que le jour (UTC).
 *
 * Usage :
 *   tail -n 5000 /var/log/nginx/access.log | node scripts/ship-bot-logs.mjs
 *   cat /var/log/nginx/access.log.1 | node scripts/ship-bot-logs.mjs
 *   zcat /var/log/nginx/access.log.2.gz | node scripts/ship-bot-logs.mjs --dry-run
 *
 * Variables d'environnement :
 *   MC_URL        adresse du tableau de bord, sans barre finale (ex. https://dashboard.exemple.net)   [obligatoire hors --dry-run]
 *   MC_SITE_ID    identifiant du site dans Mission Control                                            [obligatoire hors --dry-run]
 *   INGEST_TOKEN  jeton d'ingestion (jamais affiché)                                                  [obligatoire hors --dry-run]
 *
 * Options :
 *   --dry-run     affiche ce qui serait envoyé (résumé et lots), sans réseau ni variables obligatoires.
 *
 * ATTENTION : le serveur ne garde pas de reçu des lots. Envoyer deux fois la même ligne de journal la compte deux fois.
 * N'envoyez donc chaque ligne qu'une seule fois. Cron conseillé : un envoi par jour, juste après la rotation du journal,
 * avec le journal de la veille (complet, et jamais renvoyé) :
 *   15 0 * * *  cat /var/log/nginx/access.log.1 | node /opt/mission-control/scripts/ship-bot-logs.mjs
 * (adaptez le nom du fichier à votre rotation ; pour un journal compressé : zcat access.log.1.gz | node …).
 *
 * Code de sortie : 0 = ok ; 1 = serveur injoignable ou envoi refusé ; 2 = mauvais usage ou variable manquante.
 * Node >= 20, aucune dépendance. Non installé automatiquement sur le serveur.
 */
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** Entrées par lot envoyé (le serveur en accepte 2000 au plus). */
export const BATCH_SIZE = 500;
/** Nombre maximal d'agrégats gardés en mémoire avant envoi d'un lot partiel (protège contre un journal gigantesque). */
const MAX_KEYS = 50_000;
const PATH_MAX = 300;
const UA_MAX = 300;

/** Filtre léger : l'agent mentionne un des robots suivis. À garder alignée sur src/lib/seo/bots/catalog.ts (le serveur reste juge). */
export const BOT_HINT =
  /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|PerplexityBot|Perplexity-User|bingbot|Googlebot|Applebot|Amazonbot|Bytespider|CCBot|meta-externalagent/i;

export const looksLikeBot = (userAgent) => BOT_HINT.test(userAgent ?? "");

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

/** « 05/Dec/2026:23:30:00 +0200 » → « 2026-12-05 » en UTC (ici 21:30 UTC, même jour) ; `null` si la date est illisible. */
export function parseNginxDay(raw) {
  const m = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(raw);
  if (!m || !(m[2] in MONTHS)) return null;
  const [, dd, mon, yyyy, hh, mi, ss, sign, oh, om] = m;
  const offset = (sign === "-" ? -1 : 1) * (Number(oh) * 60 + Number(om));
  const local = new Date(Date.UTC(Number(yyyy), MONTHS[mon], Number(dd), Number(hh), Number(mi), Number(ss)));
  // Date.UTC « déborde » (32 décembre → 1er janvier) : on refuse une date qui ne se relit pas à l'identique.
  if (local.getUTCDate() !== Number(dd) || Number(hh) > 23 || Number(mi) > 59 || Number(ss) > 60) return null;
  const ms = local.getTime() - offset * 60_000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/** Chemin d'une cible de requête : sans paramètres ni ancre, commence par « / », 300 caractères au plus ; `null` sinon. */
export function pathOfTarget(target) {
  let value = target;
  const absolute = /^https?:\/\/[^/?#]*/i.exec(value);
  if (absolute) value = value.slice(absolute[0].length) || "/";
  const cut = value.search(/[?#]/);
  if (cut >= 0) value = value.slice(0, cut);
  if (!value.startsWith("/")) return null;
  return value.slice(0, PATH_MAX);
}

const unescapeField = (value) => value.replace(/\\(["\\])/g, "$1").replace(/\\x22/g, '"');

const LINE =
  /^\S+ \S+ \S+ \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) \S+ "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)"/;

/**
 * Analyse une ligne au format « combined » :
 * `IP - utilisateur [date] "METHODE /chemin HTTP/1.1" statut octets "référent" "agent"`.
 * Renvoie `{ day, path, status, userAgent }` (l'IP, le référent, l'utilisateur et les paramètres d'URL sont écartés) ou `null` si la ligne est invalide.
 */
export function parseLogLine(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  const day = parseNginxDay(m[1]);
  if (!day) return null;
  const request = unescapeField(m[2]).split(" ");
  if (request.length < 2) return null;
  const path = pathOfTarget(request[1]);
  if (!path) return null;
  const status = Number(m[3]);
  if (!(status >= 100 && status <= 599)) return null;
  return { day, path, status, userAgent: unescapeField(m[4]).slice(0, UA_MAX) };
}

/** Ajoute une ligne analysée aux agrégats (clé jour|agent|chemin|statut). Renvoie `true` si l'agent est retenu. */
export function addToAggregate(aggregate, parsed) {
  if (!parsed || !looksLikeBot(parsed.userAgent)) return false;
  const key = `${parsed.day}\u0000${parsed.userAgent}\u0000${parsed.path}\u0000${parsed.status}`;
  const row = aggregate.get(key);
  if (row) row.hits += 1;
  else aggregate.set(key, { day: parsed.day, userAgent: parsed.userAgent, path: parsed.path, status: parsed.status, hits: 1 });
  return true;
}

/** Découpe les agrégats en lots d'au plus `size` entrées. */
export function toBatches(aggregate, size = BATCH_SIZE) {
  const rows = [...aggregate.values()];
  const batches = [];
  for (let i = 0; i < rows.length; i += size) batches.push(rows.slice(i, i + size));
  return batches;
}

async function postBatch({ url, token, siteId }, entries) {
  const res = await fetch(`${url.replace(/\/+$/, "")}/api/ingest/seo-bots`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ siteId, entries }),
  });
  if (!res.ok) throw new Error(`Envoi refusé (${res.status}) : ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return res.json();
}

/** Lit l'entrée, agrège et envoie (ou affiche en --dry-run). Renvoie le code de sortie. */
export async function run({ input, env = process.env, argv = process.argv.slice(2), out = console.log, err = console.error, send = postBatch }) {
  const unknown = argv.filter((a) => a !== "--dry-run");
  if (unknown.length) {
    err(`Option inconnue : ${unknown.join(" ")}. Seule --dry-run existe.`);
    return 2;
  }
  const dry = argv.includes("--dry-run");
  const cfg = { url: env.MC_URL ?? "", siteId: env.MC_SITE_ID ?? "", token: env.INGEST_TOKEN ?? "" };
  if (!dry) {
    const missing = [["MC_URL", cfg.url], ["MC_SITE_ID", cfg.siteId], ["INGEST_TOKEN", cfg.token]].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) {
      err(`Variable(s) manquante(s) : ${missing.join(", ")}.`);
      return 2;
    }
  }
  let lines = 0;
  let invalid = 0;
  let kept = 0;
  let sent = 0;
  let aggregate = new Map();
  const flush = async () => {
    for (const entries of toBatches(aggregate)) {
      if (dry) out(JSON.stringify({ siteId: cfg.siteId || "(MC_SITE_ID)", entries }));
      else await send(cfg, entries);
      sent += entries.length;
    }
    aggregate = new Map();
  };
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      lines++;
      const parsed = parseLogLine(line);
      if (!parsed) invalid++;
      else if (addToAggregate(aggregate, parsed)) kept++;
      if (aggregate.size >= MAX_KEYS) await flush();
    }
    await flush();
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 1;
  }
  out(`${lines} ligne(s) lue(s), ${invalid} invalide(s), ${kept} passage(s) de robot, ${sent} agrégat(s) ${dry ? "à envoyer (simulation, rien n'a été envoyé)" : "envoyé(s)"}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run({ input: process.stdin });
}
