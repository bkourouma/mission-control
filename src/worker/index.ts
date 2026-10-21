import "dotenv/config";
import type { Account } from "@/generated/prisma/client";
import { mapLimit } from "@/lib/async";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { runAlerts } from "@/lib/alerts/engine";
import { imapConnectionFor, readSettings } from "@/lib/email/accounts";
import { watchInbox } from "@/lib/email/imap";
import { listDueAccounts, pruneOldEmails, syncAccount } from "@/lib/email/sync";
import { runGa4Imports } from "@/lib/seo/ga4-import";
import { runGscImports } from "@/lib/seo/gsc-import";
import { runPendingPurges } from "@/lib/seo/purge";
import { runDueChecks } from "@/lib/seo-keywords";
import { sharedSerper } from "@/lib/serper";
import { channelLabel, listDueChannels, pruneVideoSnapshots, syncChannel } from "@/lib/youtube/sync";

/**
 * Worker de synchronisation — à lancer À CÔTÉ du site (`npm run dev:all` en dev, un 2ᵉ processus pm2 en prod).
 *
 *  1. Sondage de secours : toutes les N secondes (SYNC_INTERVAL_SECONDS), synchronise les comptes « dus »
 *     (Gmail : incrémental via l'historique ; IMAP : nouveaux UID + statuts).
 *  2. Temps réel IMAP : une connexion IDLE par compte IMAP ; dès que le serveur signale un changement,
 *     on synchronise ce compte sans attendre le prochain sondage.
 *  3. Entretien : purge horaire des vieux emails archivés.
 */

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const intervalMs = getEnv().SYNC_INTERVAL_SECONDS * 1000;

async function runSync(account: Pick<Account, "id" | "label">) {
  const r = await syncAccount(account.id);
  if (r.skipped) return;
  if (!r.ok) log(`✗ ${account.label} — ${r.error}`);
  else if (r.created || r.removed || r.updated) {
    log(`✓ ${account.label} — +${r.created} nouveau(x), ${r.removed} retiré(s), non lus : ${r.unreadCount}${r.urgentCreated ? `, dont ${r.urgentCreated} URGENT` : ""}`);
  }
}

// ── 1. Sondage ───────────────────────────────────────────────

let polling = false;
async function poll() {
  if (polling) return; // un tour lent ne doit pas se chevaucher avec le suivant
  polling = true;
  try {
    const due = await listDueAccounts(intervalMs);
    await mapLimit(due, 2, (a) => runSync(a));
  } catch (err) {
    log(`✗ sondage : ${(err as Error).message}`);
  } finally {
    polling = false;
  }
}

// ── 2. Temps réel IMAP (IDLE) ────────────────────────────────

interface Watcher {
  stop: () => Promise<void>;
  /** Identifiants avec lesquels la connexion a été ouverte : s'ils changent, on reconnecte. */
  credentialsEnc: string;
}
const watchers = new Map<string, Watcher>();

function startWatcher(account: Account) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let handle: { close: () => Promise<void> } | undefined;
  let attempt = 0;
  let debounce: NodeJS.Timeout | undefined;

  const onActivity = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void runSync(account), 2000); // regroupe les rafales d'événements
  };

  const connect = async () => {
    if (stopped) return;
    try {
      handle = await watchInbox(imapConnectionFor(account), {
        onActivity,
        onClose: () => {
          handle = undefined;
          scheduleReconnect();
        },
      });
      if (attempt > 0) log(`↺ IDLE reconnecté : ${account.label}`);
      attempt = 0;
    } catch {
      scheduleReconnect();
    }
  };
  const scheduleReconnect = () => {
    if (stopped) return;
    attempt++;
    // 5 s, 10 s, 20 s… plafonné à 5 min : un serveur en panne n'est pas martelé.
    timer = setTimeout(connect, Math.min(5_000 * 2 ** (attempt - 1), 300_000));
  };

  void connect();
  return {
    credentialsEnc: account.credentialsEnc,
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(debounce);
      await handle?.close();
    },
  } satisfies Watcher;
}

/** Aligne les connexions IDLE sur les comptes IMAP actifs (ajout / suppression / pause à chaud). */
async function reconcileWatchers() {
  try {
    const accounts = await prisma.account.findMany({
      where: { provider: "IMAP", enabled: true, status: { not: "NEEDS_REAUTH" } },
    });
    const wanted = new Map(accounts.filter((a) => !readSettings(a).demo).map((a) => [a.id, a]));

    for (const [id, w] of watchers) {
      if (wanted.get(id)?.credentialsEnc !== w.credentialsEnc) {
        await w.stop();
        watchers.delete(id);
      }
    }
    for (const [id, account] of wanted) {
      if (!watchers.has(id)) {
        watchers.set(id, startWatcher(account));
        log(`👂 IDLE actif : ${account.label}`);
      }
    }
  } catch (err) {
    log(`✗ IDLE : ${(err as Error).message}`);
  }
}

// ── 2 bis. Alertes WhatsApp ──────────────────────────────────

let alerting = false;
async function alertsTick() {
  if (alerting) return;
  alerting = true;
  try {
    const r = await runAlerts();
    if (r.status === "sent") log(`📲 Alerte WhatsApp envoyée (${r.count} situation${(r.count ?? 0) > 1 ? "s" : ""})`);
    else if (r.status === "failed") log(`✗ Alerte WhatsApp non envoyée : ${r.error}`);
  } catch (err) {
    log(`✗ alertes : ${(err as Error).message}`);
  } finally {
    alerting = false;
  }
}

// ── 2 ter. YouTube ───────────────────────────────────────────

let youtubeBusy = false;
/** Chaînes « dues » (toutes les heures) : chiffres publics, nouvelles vidéos, relevés de lancement ; statistiques détaillées toutes les 6 h. */
async function youtubeTick() {
  if (youtubeBusy) return;
  youtubeBusy = true;
  try {
    for (const c of await listDueChannels()) {
      const r = await syncChannel(c.id);
      if (!r.ok) log(`✗ YouTube ${channelLabel(c)} — ${r.error}`);
    }
  } catch (err) {
    log(`✗ YouTube : ${(err as Error).message}`);
  } finally {
    youtubeBusy = false;
  }
}

// ── 2 quater. Mots-clés objectifs (1re page Google, chaque semaine) ──

let serpBusy = false;
/** Relève la 1re page Google des mots-clés objectifs dont le dernier relevé date d'une semaine (rien sans clé Serper). */
async function serpTick() {
  const serp = sharedSerper();
  if (!serp || serpBusy) return;
  serpBusy = true;
  try {
    const r = await runDueChecks(serp);
    if (r.checked) log(`🔎 ${r.checked} mot(s)-clé(s) objectif(s) relevé(s) dans Google`);
    if (r.error) log(`✗ relevé Google : ${r.error}`);
  } catch (err) {
    log(`✗ relevé Google : ${(err as Error).message}`);
  } finally {
    serpBusy = false;
  }
}

// ── 2 quinquies. Module SEO : imports Search Console et GA4 ──

let purgeBusy = false;
/**
 * Reprend les purges de données (changement de propriété Search Console / GA4) dont le processus s'est arrêté : marqueur au signe
 * de vie périmé. Une requête indexée quand il n'y a rien à faire. Appelée au début de chaque tour SEO et toutes les minutes.
 */
async function purgeTick() {
  if (purgeBusy) return;
  purgeBusy = true;
  try {
    const n = await runPendingPurges();
    if (n) log(`🧹 ${n} purge(s) de données SEO reprise(s) et terminée(s)`);
  } catch (err) {
    log(`✗ purge SEO : ${(err as Error).message}`);
  } finally {
    purgeBusy = false;
  }
}

let seoBusy = false;
/**
 * Imports du module SEO, toutes les heures : Search Console (clics, impressions, CTR, position) puis GA4 (sessions et
 * conversions organiques). Les deux sont indépendants : l'échec de l'un n'empêche pas l'autre. Ils sont idempotents et
 * rapides quand il n'y a rien à faire ; leurs collectes sont tracées dans `SeoSyncRun` (3 tentatives, puis FAILED).
 */
async function seoTick() {
  if (seoBusy) return;
  seoBusy = true;
  try {
    void purgeTick(); // lance la reprise d'une purge interrompue AVANT les imports, sans les attendre (ils sautent les sites en cours de purge)
    for (const [label, run] of [
      ["Search Console", runGscImports],
      ["GA4", runGa4Imports],
    ] as const) {
      try {
        const r = await run();
        if (r.rows) log(`📈 ${label} : ${r.rows} ligne(s) importée(s) sur ${r.sites} site(s)`);
        if (r.failures) log(`✗ ${label} : ${r.failures} site(s) en échec`);
      } catch (err) {
        log(`✗ ${label} : ${(err as Error).message}`);
      }
    }
  } finally {
    seoBusy = false;
  }
}

// ── 3. Démarrage / arrêt ─────────────────────────────────────

async function main() {
  const count = await prisma.account.count({ where: { enabled: true } });
  log(`Mission Control worker — ${count} compte(s) actif(s), sondage toutes les ${intervalMs / 1000}s`);

  await reconcileWatchers();
  await poll();
  void youtubeTick();
  void serpTick();
  void seoTick();

  const timers = [
    setInterval(() => void poll(), 10_000), // toutes les 10 s on regarde quels comptes sont « dus »
    setInterval(() => void reconcileWatchers(), 60_000),
    setInterval(() => void alertsTick(), 30_000),
    setInterval(() => void youtubeTick(), 5 * 60_000),
    setInterval(() => void serpTick(), 15 * 60_000),
    setInterval(() => void seoTick(), 3_600_000), // imports SEO (Search Console, GA4) : toutes les heures
    setInterval(() => void purgeTick(), 60_000), // reprise des purges interrompues : toutes les minutes
    setInterval(() => void pruneVideoSnapshots().catch(() => 0), 24 * 3_600_000),
    setInterval(
      () => void pruneOldEmails().then((n) => n && log(`🧹 ${n} ancien(s) email(s) archivé(s) purgé(s)`)),
      3_600_000,
    ),
  ];

  const shutdown = async (signal: string) => {
    log(`${signal} reçu — arrêt propre…`);
    timers.forEach(clearInterval);
    await Promise.allSettled([...watchers.values()].map((w) => w.stop()));
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
