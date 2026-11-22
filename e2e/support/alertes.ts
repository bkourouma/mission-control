import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { DB_FILE } from "../env.cjs";
import {
  pageErrorKey,
  positionDropKey,
  serializeAlertDetail,
  trafficDropKey,
  type AlertDetail,
  type AlertSeverity,
  type AlertStatus,
  type SeoAlertKind,
} from "../../src/lib/seo/alerts/types";

/**
 * Amorçage d'alertes SEO pour les tests e2e. En production, seules les évaluations du worker (src/worker, jamais lancé
 * en test) créent des lignes `SeoAlert` (src/lib/seo/alerts/store.ts, `reconcileAlerts`) : aucune route ne le fait.
 * Les lignes sont donc écrites directement dans la base de TEST (`DB_FILE` = e2e/.data/e2e.db, jamais une autre base),
 * même approche que `preparerSiteBlog` (e2e/support/blog.ts). Pour rester cohérentes avec le moteur, elles reprennent
 * ses clés de dédoublonnage et son format de détail (`serializeAlertDetail` valide le détail comme le moteur), et le
 * format des dates de Prisma pour SQLite (ISO 8601 avec « +00:00 »).
 */

export interface AlerteAmorce {
  kind: Extract<SeoAlertKind, "position_drop" | "page_error" | "traffic_drop">;
  title: string;
  subject: string;
  severity: AlertSeverity;
  status: AlertStatus;
  detail: AlertDetail;
  /** Dernière constatation, en jours avant maintenant (0 par défaut) : la liste filtre par défaut sur 30 jours. */
  ilYaJours?: number;
}

/** Date au format écrit par Prisma dans SQLite (ex. « 2026-11-22T14:34:40.457+00:00 »). */
function datePrisma(d: Date): string {
  return d.toISOString().replace(/Z$/, "+00:00");
}

/** Lundi (AAAA-MM-JJ, UTC) de la semaine de `d` : semaine de relevé des clés hebdomadaires. */
function lundi(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

function cleDe(siteId: string, a: AlerteAmorce, vu: Date): string {
  const unique = randomUUID().slice(0, 8); // plusieurs alertes du même type sur un même site restent distinctes
  switch (a.kind) {
    case "position_drop":
      return positionDropKey({ siteId, keywordId: `e2e${unique}`, device: a.detail.device ?? "desktop", weekStart: lundi(vu) });
    case "page_error":
      return pageErrorKey({ siteId, url: `${a.detail.page ?? "https://example.com/"}#${unique}`, since: vu.toISOString().slice(0, 10) });
    case "traffic_drop":
      return `${trafficDropKey({ siteId, weekStart: lundi(vu) })}:${unique}`;
  }
}

/** Écrit les alertes du site dans la base e2e et renvoie leurs identifiants, dans l'ordre donné. */
export function amorcerAlertes(siteId: string, alertes: AlerteAmorce[]): string[] {
  const db = new Database(DB_FILE, { fileMustExist: true });
  try {
    db.pragma("busy_timeout = 10000");
    const site = db.prepare(`SELECT "id" FROM "Site" WHERE "id" = ?`).get(siteId);
    if (!site) throw new Error(`amorcerAlertes : site ${siteId} absent de la base e2e`);
    const insert = db.prepare(
      `INSERT INTO "SeoAlert" ("id","siteId","kind","dedupKey","subject","title","detail","severity","status",
         "firstSeenAt","lastSeenAt","resolvedAt","notifiedAt","autoResolved","ruleId")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL)`,
    );
    const ids: string[] = [];
    const tout = db.transaction(() => {
      for (const a of alertes) {
        const vu = new Date(Date.now() - (a.ilYaJours ?? 0) * 86_400_000);
        const premier = new Date(vu.getTime() - 3_600_000);
        const id = `e2ealerte${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        insert.run(
          id,
          siteId,
          a.kind,
          cleDe(siteId, a, vu),
          a.subject,
          a.title,
          serializeAlertDetail(a.detail),
          a.severity,
          a.status,
          datePrisma(premier),
          datePrisma(vu),
          a.status === "RESOLVED" ? datePrisma(vu) : null,
        );
        ids.push(id);
      }
    });
    tout();
    return ids;
  } finally {
    db.close();
  }
}
