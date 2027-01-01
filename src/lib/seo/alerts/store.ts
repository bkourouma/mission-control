import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { AlertCandidate, OpenAlertRef, RecentAlertRef } from "./eval-types";
import { MAIL_MORE_PREFIX, mailKey } from "./email-logic";
import { rankOf } from "./keyword-lines";
import { MORE_PREFIX, overflowIds } from "./overflow-key";
import { isAlertKind, parseAlertDetail, serializeAlertDetail, type AlertDetail, type AlertDetailValue, type AlertSeverity, type AlertStatus, type ResolvedCause, type SeoAlertKind } from "./types";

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
 *
 * Deux autres réarmements, même mécanisme, décidés par `alert-episodes.ts` pour les alertes de baisse : `escalate` (une alerte ouverte
 * « à surveiller » devient critique ; elle repasse « ouverte » si elle était « vue ») et `rearm` (rouverte après avoir été close faute de
 * preuve). Une alerte déjà critique n'est jamais réarmée par `escalate` : l'aggravation envoie donc un seul message. Une critique déjà
 * envoyée, puis ramenée à « à surveiller », garde la marque `criticalNotified` : si elle redevient critique, rien ne repart. La date
 * d'apparition d'origine d'une alerte réarmée reste dans `detail.appearedAt` (voir `appearedAtOf` dans `types.ts`).
 */

/** Alertes de baisse : les seules dont on note la position annoncée. */
const RANKED_KINDS: readonly SeoAlertKind[] = ["position_drop", "position_drop_batch", "leave_top10"];

/** Ce que la mise à jour `c` doit garder de l'ancien détail. */
function carriedOver(row: { severity: string; notifiedAt: Date | null; detail: string }, c: Pick<AlertCandidate, "kind" | "severity">): Pick<AlertDetail, "appearedAt" | "announcedAt" | "mailedAt" | "announcedRank" | "criticalNotified"> {
  const old = parseAlertDetail(row.detail);
  const { appearedAt, announcedAt, mailedAt, criticalNotified } = old;
  const lowered = row.severity === "critical" && c.severity !== "critical" && row.notifiedAt !== null;
  // Premier changement de contenu après l'envoi : la position annoncée est notée avant d'être remplacée.
  const announcedRank = old.announcedRank ?? (row.notifiedAt && RANKED_KINDS.includes(c.kind) ? rankOf(old) : null);
  return {
    ...(appearedAt ? { appearedAt } : {}),
    ...(announcedAt ? { announcedAt } : {}),
    ...(mailedAt ? { mailedAt } : {}),
    ...(announcedRank !== null ? { announcedRank } : {}),
    ...(criticalNotified || lowered ? { criticalNotified: true } : {}),
  };
}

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
    select: { dedupKey: true, kind: true, subject: true, detail: true, ruleId: true, severity: true },
    orderBy: { firstSeenAt: "asc" },
  });
  const out: OpenAlertRef[] = [];
  for (const r of rows) {
    if (!isAlertKind(r.kind)) continue;
    out.push({ dedupKey: r.dedupKey, kind: r.kind, subject: r.subject, detail: parseAlertDetail(r.detail), ruleId: r.ruleId, severity: r.severity as AlertSeverity });
  }
  return out;
}

/** Au-delà, une alerte résolue ne sert plus à reconnaître une baisse déjà signalée (l'historique de relevés lu est de 12 semaines). */
const RECENT_DAYS = 14 * 7;

/** Alertes ouvertes, ou résolues récemment, du site pour ces types. Cannibalisation : toutes (une par mot-clé, sans limite de durée). */
export async function loadRecentAlerts(siteId: string, kinds: readonly SeoAlertKind[], now: Date): Promise<RecentAlertRef[]> {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  const rows = await prisma.seoAlert.findMany({
    where: {
      siteId,
      kind: { in: kinds.filter((k) => k !== "digest") },
      OR: [{ status: { in: ["OPEN", "SEEN"] } }, { firstSeenAt: { gte: since } }, { kind: "cannibalisation" }],
    },
    select: { dedupKey: true, kind: true, subject: true, detail: true, ruleId: true, severity: true, status: true, autoResolved: true, notifiedAt: true },
    orderBy: { firstSeenAt: "asc" },
  });
  return rows.flatMap((r) =>
    isAlertKind(r.kind)
      ? [{ dedupKey: r.dedupKey, kind: r.kind, subject: r.subject, detail: parseAlertDetail(r.detail), ruleId: r.ruleId, severity: r.severity as AlertSeverity, status: r.status as AlertStatus, autoResolved: r.autoResolved, notified: r.notifiedAt !== null }]
      : [],
  );
}

/** Détail d'une alerte réarmée : sa date d'apparition d'origine y est notée, puisque `firstSeenAt` repart à maintenant. */
const rearmedDetail = (detail: AlertDetail, origin: string | undefined, firstSeenAt: Date): string =>
  serializeAlertDetail({ ...detail, appearedAt: origin ?? firstSeenAt.toISOString() });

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
 * gardant l'historique. Un message groupé (« …et N autres ») qui citait l'alerte est archivé aussi : sinon il la ferait passer pour déjà
 * envoyée, et un nouveau groupe identique aurait la même clé. Les autres alertes qu'il citait sont d'abord notées comme envoyées.
 * Renvoie la date du message qui avait annoncé l'alerte, par canal (`announcedAt` : WhatsApp ; `mailedAt` : e-mail).
 */
async function archiveSendLogs(tx: Prisma.TransactionClient, dedupKey: string, alertId: string, episodeStart: Date): Promise<{ announcedAt: Date | null; mailedAt: Date | null }> {
  const grouped = await tx.alertLog.findMany({ where: { dedupKey: { startsWith: MORE_PREFIX, contains: alertId } }, select: { dedupKey: true, status: true, updatedAt: true } });
  const groupedKeys = grouped.filter((g) => overflowIds(g.dedupKey).includes(alertId));
  const mailed = await tx.alertLog.findFirst({
    where: { status: "SENT", updatedAt: { gte: episodeStart }, OR: [{ dedupKey: mailKey(alertId) }, { dedupKey: { startsWith: MAIL_MORE_PREFIX, contains: alertId } }] },
    select: { updatedAt: true },
  });
  let announcedAt = groupedKeys.find((g) => g.status === "SENT")?.updatedAt ?? null;
  for (const g of groupedKeys) {
    if (g.status === "SENT") await tx.seoAlert.updateMany({ where: { id: { in: overflowIds(g.dedupKey) }, notifiedAt: null }, data: { notifiedAt: g.updatedAt } });
  }
  for (const key of [dedupKey, mailKey(alertId), ...groupedKeys.map((g) => g.dedupKey)]) {
    const log = await tx.alertLog.findUnique({ where: { dedupKey: key }, select: { id: true, status: true, updatedAt: true } });
    if (!log) continue;
    if (key === dedupKey && log.status === "SENT") announcedAt ??= log.updatedAt;
    // Une clé d'archive déjà prise (même début d'épisode) ne doit jamais faire échouer la transaction : suffixe numérique.
    let target = `${key}#${episodeStart.getTime()}`;
    for (let n = 2; await tx.alertLog.findUnique({ where: { dedupKey: target }, select: { id: true } }); n++) target = `${key}#${episodeStart.getTime()}-${n}`;
    // `updatedAt` est repassé tel quel : le renommage ne doit pas changer la date du journal (historique, relecture des échecs).
    await tx.alertLog.update({ where: { id: log.id }, data: { dedupKey: target, updatedAt: log.updatedAt } });
  }
  return { announcedAt, mailedAt: mailed?.updatedAt ?? null };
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
  /** Motif de résolution automatique par clé (voir `EvaluationResult.resolveCauses`). */
  resolveCauses?: Readonly<Record<string, ResolvedCause>>;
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
      const existing = new Map<string, { id: string; siteId: string; status: string; severity: string; autoResolved: boolean; detail: string; firstSeenAt: Date; notifiedAt: Date | null }>();
      for (const part of chunks(candidates.map((c) => c.dedupKey))) {
        const rows = await tx.seoAlert.findMany({ where: { dedupKey: { in: part } }, select: { id: true, dedupKey: true, siteId: true, status: true, severity: true, autoResolved: true, detail: true, firstSeenAt: true, notifiedAt: true } });
        for (const r of rows) existing.set(r.dedupKey, r);
      }

      // 2. Règles encore présentes (clé étrangère ruleId).
      const wantedRules = [...new Set(candidates.map((c) => c.ruleId).filter((id): id is string => !!id))];
      const rules = wantedRules.length ? await existingRuleIds(tx, siteId, wantedRules) : new Set<string>();

      // 3. Création, mise à jour, réouverture.
      for (const c of candidates) {
        const row = existing.get(c.dedupKey);
        const kept = row ? carriedOver(row, c) : {};
        const common = { subject: c.subject, title: c.title, detail: serializeAlertDetail({ ...c.detail, ...kept }), severity: c.severity, lastSeenAt: now };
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
        } else if (row.status === "RESOLVED" && row.autoResolved && c.rearm) {
          // Close faute de preuve, puis confirmée : un nouveau message part (une fois). C'est une nouvelle annonce, pas une aggravation.
          await archiveSendLogs(tx, c.dedupKey, row.id, row.firstSeenAt);
          await tx.seoAlert.update({ where: { id: row.id }, data: { ...common, detail: rearmedDetail(c.detail, kept.appearedAt, row.firstSeenAt), status: "OPEN", resolvedAt: null, autoResolved: false, notifiedAt: null, firstSeenAt: now } });
          summary.reopened++;
        } else if (row.status === "RESOLVED" && row.autoResolved) {
          // La condition était disparue et revient : on rouvre, sans effacer notifiedAt (pas de nouvel envoi).
          await tx.seoAlert.update({ where: { id: row.id }, data: { ...common, status: "OPEN", resolvedAt: null, autoResolved: false } });
          summary.reopened++;
        } else if (c.escalate && c.severity === "critical" && row.severity !== "critical" && !kept.criticalNotified) {
          // Même alerte, devenue critique : rouverte à la lecture et réarmée, un seul nouveau message.
          const sent = await archiveSendLogs(tx, c.dedupKey, row.id, row.firstSeenAt);
          const announcedAt = sent.announcedAt ?? row.notifiedAt;
          const rank = kept.announcedRank ?? rankOf(parseAlertDetail(row.detail));
          const announced = { ...(rank !== null && (announcedAt || sent.mailedAt) ? { announcedRank: rank } : {}), ...(announcedAt ? { announcedAt: announcedAt.toISOString() } : {}), ...(sent.mailedAt ? { mailedAt: sent.mailedAt.toISOString() } : {}) };
          await tx.seoAlert.update({ where: { id: row.id }, data: { ...common, detail: rearmedDetail({ ...c.detail, ...announced }, kept.appearedAt, row.firstSeenAt), status: "OPEN", notifiedAt: null, firstSeenAt: now } });
          summary.updated++;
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
        select: { id: true, dedupKey: true, detail: true },
      });
      const closing = open.filter((r) => !alive.has(r.dedupKey));
      for (const r of closing) {
        const resolvedCause = o.resolveCauses?.[r.dedupKey];
        if (resolvedCause) await tx.seoAlert.update({ where: { id: r.id }, data: { detail: serializeAlertDetail({ ...parseAlertDetail(r.detail), resolvedCause }) } });
      }
      const toResolve = closing.map((r) => r.id);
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
