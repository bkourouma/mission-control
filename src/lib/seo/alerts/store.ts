import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";
import { mailKey } from "./email-logic";
import { isAlertKind, parseAlertDetail, serializeAlertDetail, type AlertDetailValue, type SeoAlertKind } from "./types";

/**
 * Enregistrement des alertes SEO. Les évaluateurs ne font jamais d'écriture : ils renvoient des candidats et des clés à
 * garder, et `reconcileAlerts` crée, met à jour, rouvre ou résout automatiquement les lignes `SeoAlert` d'un site pour un
 * ensemble de types donné. L'opération est idempotente : deux appels successifs avec les mêmes entrées ne créent, ne
 * résolvent et ne rouvrent rien au second passage.
 *
 * Réarmement (alerte « Page importante non indexée » seulement, via `returnedKeys` et `AlertCandidate.reentry`) : quand une
 * observation positive confirme le retour à la normale (page vue indexée), l'alerte résolue automatiquement est marquée
 * `returnedToIndex` dans son détail. Si elle se rouvre ensuite, elle est RÉARMÉE : `notifiedAt` effacé, `firstSeenAt` remis à
 * maintenant (fenêtre d'envoi de 12 h) et journaux d'envoi (WhatsApp, e-mail) archivés sous une autre clé, de sorte que chaque
 * canal envoie exactement un nouveau message. Sans ce marqueur (résolue pour une autre raison), la réouverture n'envoie rien.
 */

export interface ReconcileSummary {
  created: number;
  updated: number;
  resolved: number;
  reopened: number;
}

/** Taille des lots pour les clauses `IN` (SQLite limite le nombre de variables d'une requête). */
const CHUNK = 400;

function chunks<T>(list: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Alertes OPEN ou SEEN du site pour ces types (détail décodé sans jamais lever). */
export async function loadOpenAlerts(siteId: string, kinds: readonly SeoAlertKind[]): Promise<OpenAlertRef[]> {
  if (kinds.length === 0) return [];
  const rows = await prisma.seoAlert.findMany({
    where: { siteId, kind: { in: [...kinds] }, status: { in: ["OPEN", "SEEN"] } },
    select: { dedupKey: true, kind: true, subject: true, detail: true, ruleId: true },
    orderBy: { firstSeenAt: "asc" },
  });
  const out: OpenAlertRef[] = [];
  for (const r of rows) {
    if (!isAlertKind(r.kind)) continue;
    out.push({ dedupKey: r.dedupKey, kind: r.kind, subject: r.subject, detail: parseAlertDetail(r.detail), ruleId: r.ruleId });
  }
  return out;
}

async function existingRuleIds(tx: Prisma.TransactionClient, siteId: string, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(ids)) {
    const rows = await tx.seoAlertRule.findMany({ where: { id: { in: part }, siteId }, select: { id: true } });
    for (const r of rows) found.add(r.id);
  }
  return found;
}

/**
 * Met de côté les journaux d'envoi du précédent épisode d'une alerte (clé WhatsApp = `dedupKey`, clé e-mail = `seomail:<id>`)
 * en les renommant avec le début de cet épisode (dates du journal inchangées) : chaque canal ne les retrouve plus et envoie de nouveau, une fois, tout en
 * gardant l'historique.
 */
async function archiveSendLogs(tx: Prisma.TransactionClient, dedupKey: string, alertId: string, episodeStart: Date): Promise<void> {
  for (const key of [dedupKey, mailKey(alertId)]) {
    const log = await tx.alertLog.findUnique({ where: { dedupKey: key }, select: { id: true, updatedAt: true } });
    if (!log) continue;
    // Une clé d'archive déjà prise (même début d'épisode) ne doit jamais faire échouer la transaction : suffixe numérique.
    let target = `${key}#${episodeStart.getTime()}`;
    for (let n = 2; await tx.alertLog.findUnique({ where: { dedupKey: target }, select: { id: true } }); n++) target = `${key}#${episodeStart.getTime()}-${n}`;
    // `updatedAt` est repassé tel quel : le renommage ne doit pas changer la date du journal (historique, relecture des échecs).
    await tx.alertLog.update({ where: { id: log.id }, data: { dedupKey: target, updatedAt: log.updatedAt } });
  }
}

export async function reconcileAlerts(o: {
  siteId: string;
  kinds: readonly SeoAlertKind[];
  candidates: readonly AlertCandidate[];
  keepKeys: readonly string[];
  /** Dernière valeur observée (`detail.current`) pour certaines clés de `keepKeys` (préserve `firstSeenAt`/`before`/`beforeWeek`/`title`). */
  keepCurrent?: Readonly<Record<string, AlertDetailValue>>;
  /** Clés vues « revenues à la normale » pendant ce passage (voir `EvaluationResult.returnedKeys`). */
  returnedKeys?: readonly string[];
  now: Date;
}): Promise<ReconcileSummary> {
  const { siteId, now } = o;
  const kinds = new Set<SeoAlertKind>(o.kinds);
  const summary: ReconcileSummary = { created: 0, updated: 0, resolved: 0, reopened: 0 };
  if (kinds.size === 0) return summary;

  // Candidats des types gérés seulement ; une même clé donnée deux fois garde la dernière version.
  const byKey = new Map<string, AlertCandidate>();
  for (const c of o.candidates) if (kinds.has(c.kind)) byKey.set(c.dedupKey, c);
  const candidates = [...byKey.values()];
  const keep = [...new Set(o.keepKeys)].filter((k) => !byKey.has(k));

  await prisma.$transaction(
    async (tx) => {
      // 1. Lignes existantes des candidats.
      const existing = new Map<string, { id: string; siteId: string; status: string; autoResolved: boolean; detail: string; firstSeenAt: Date }>();
      for (const part of chunks(candidates.map((c) => c.dedupKey))) {
        const rows = await tx.seoAlert.findMany({ where: { dedupKey: { in: part } }, select: { id: true, dedupKey: true, siteId: true, status: true, autoResolved: true, detail: true, firstSeenAt: true } });
        for (const r of rows) existing.set(r.dedupKey, r);
      }

      // 2. Règles encore présentes (clé étrangère ruleId).
      const wantedRules = [...new Set(candidates.map((c) => c.ruleId).filter((id): id is string => !!id))];
      const rules = wantedRules.length ? await existingRuleIds(tx, siteId, wantedRules) : new Set<string>();

      // 3. Création, mise à jour, réouverture.
      for (const c of candidates) {
        const common = { subject: c.subject, title: c.title, detail: serializeAlertDetail(c.detail), severity: c.severity, lastSeenAt: now };
        const row = existing.get(c.dedupKey);
        if (!row) {
          await tx.seoAlert.create({
            data: {
              siteId,
              kind: c.kind,
              dedupKey: c.dedupKey,
              ...common,
              status: "OPEN",
              firstSeenAt: now,
              ruleId: c.ruleId && rules.has(c.ruleId) ? c.ruleId : null,
            },
          });
          summary.created++;
          continue;
        }
        if (row.siteId !== siteId) continue; // clé d'un autre site : on n'y touche jamais
        if (row.status === "RESOLVED" && !row.autoResolved) {
          // Résolue à la main : la ligne reste strictement intacte (ne jamais écraser lastSeenAt ni le contenu).
          continue;
        }
        if (row.status === "RESOLVED" && row.autoResolved && c.unconfirmed) {
          // Anti-oscillation : une alerte auto-résolue ne se rouvre jamais sur un relevé SUSPECT / non confirmé.
          continue;
        }
        if (row.status === "RESOLVED" && row.autoResolved && c.reentry && parseAlertDetail(row.detail).returnedToIndex === true) {
          // Retour à la normale constaté, puis la condition revient : nouvel épisode, un nouveau message part (une fois).
          await archiveSendLogs(tx, c.dedupKey, row.id, row.firstSeenAt);
          await tx.seoAlert.update({
            where: { id: row.id },
            data: { ...common, title: c.reentry.title, detail: serializeAlertDetail(c.reentry.detail), status: "OPEN", resolvedAt: null, autoResolved: false, notifiedAt: null, firstSeenAt: now },
          });
          summary.reopened++;
        } else if (row.status === "RESOLVED" && row.autoResolved) {
          // La condition était disparue et revient : on rouvre, sans effacer notifiedAt (pas de nouvel envoi).
          await tx.seoAlert.update({ where: { id: row.id }, data: { ...common, status: "OPEN", resolvedAt: null, autoResolved: false } });
          summary.reopened++;
        } else {
          // OPEN ou SEEN : statut inchangé, contenu et lastSeenAt rafraîchis.
          await tx.seoAlert.update({ where: { id: row.id }, data: common });
          summary.updated++;
        }
      }

      // 4. Clés à garder : lastSeenAt (+ detail.current si fourni), seulement si l'alerte est encore ouverte.
      //    `firstSeenAt`, `title`, `detail.before`, `detail.after` et `detail.beforeWeek` restent strictement intacts.
      const keepCurrent = o.keepCurrent;
      const keepWithCurrent = keepCurrent ? keep.filter((k) => Object.prototype.hasOwnProperty.call(keepCurrent, k)) : [];
      const keepPlain = keepCurrent ? keep.filter((k) => !Object.prototype.hasOwnProperty.call(keepCurrent, k)) : keep;
      for (const part of chunks(keepPlain)) {
        await tx.seoAlert.updateMany({ where: { siteId, dedupKey: { in: part }, status: { in: ["OPEN", "SEEN"] } }, data: { lastSeenAt: now } });
      }
      if (keepCurrent && keepWithCurrent.length > 0) {
        for (const part of chunks(keepWithCurrent)) {
          const rows = await tx.seoAlert.findMany({
            where: { siteId, dedupKey: { in: part }, status: { in: ["OPEN", "SEEN"] } },
            select: { id: true, dedupKey: true, detail: true },
          });
          for (const r of rows) {
            const detail = parseAlertDetail(r.detail);
            const nextDetail = serializeAlertDetail({ ...detail, current: keepCurrent[r.dedupKey] });
            await tx.seoAlert.update({
              where: { id: r.id },
              data: { lastSeenAt: now, ...(nextDetail !== r.detail ? { detail: nextDetail } : {}) },
            });
          }
        }
      }

      // 5. Résolution automatique : ouvertes du site et des types gérés, ni candidates ni à garder.
      const alive = new Set<string>([...byKey.keys(), ...keep]);
      const open = await tx.seoAlert.findMany({
        where: { siteId, kind: { in: [...kinds] }, status: { in: ["OPEN", "SEEN"] } },
        select: { id: true, dedupKey: true },
      });
      const toResolve = open.filter((r) => !alive.has(r.dedupKey)).map((r) => r.id);
      for (const part of chunks(toResolve)) {
        const res = await tx.seoAlert.updateMany({
          where: { id: { in: part }, status: { in: ["OPEN", "SEEN"] } },
          data: { status: "RESOLVED", resolvedAt: now, autoResolved: true },
        });
        summary.resolved += res.count;
      }

      // 6. Retour à la normale constaté : marque les alertes résolues automatiquement (après l'étape 5, pour celles qui
      //    viennent d'être résolues). Déjà marquée : rien à écrire (idempotent).
      const returned = [...new Set(o.returnedKeys ?? [])].filter((k) => !byKey.has(k));
      for (const part of chunks(returned)) {
        const rows = await tx.seoAlert.findMany({
          where: { siteId, kind: { in: [...kinds] }, dedupKey: { in: part }, status: "RESOLVED", autoResolved: true },
          select: { id: true, detail: true },
        });
        for (const r of rows) {
          const detail = parseAlertDetail(r.detail);
          if (detail.returnedToIndex === true) continue;
          await tx.seoAlert.update({ where: { id: r.id }, data: { detail: serializeAlertDetail({ ...detail, returnedToIndex: true }) } });
        }
      }
    },
    { timeout: 60_000, maxWait: 30_000 },
  );

  return summary;
}
