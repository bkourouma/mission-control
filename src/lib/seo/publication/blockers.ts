/**
 * Évaluateur de blocages avant mise en ligne d'une page web / PR GitHub.
 *
 * Service en LECTURE SEULE sur Prisma (aucune écriture en base, aucun appel WordPress ni DataForSEO).
 * Agrège :
 *  1. les `AuditIssue` (severity = "ERROR") du dernier `SiteAudit` SUCCESS non purgé (sur `targetUrl` + scope = "site") ;
 *  2. les `AuditStructuredIssue` (severity = "error") du dernier audit sur `targetUrl` ;
 *  3. les `SeoAlert` ouvertes (`OPEN` | `SEEN`) bloquantes (`page_error`, `new_blocking_issue`) visant `targetUrl` ou le site ;
 *  4. les erreurs/avertissements du `PreflightReport` (fourni ou exécuté via `runPreflight`).
 *
 * Exception PR correctrice : lorsque `fixesCheckIds` (ou `recommendationSource === "AUDIT"` avec preflight) cible un constat
 * pré-existant en production, ce constat est déplacé dans `resolvedByPr` (`ignoredByFix: true`) afin que la décision repose
 * sur le `PreflightReport` (ou la prévisualisation PR).
 */
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { normalizeHost } from "@/lib/search";
import { parseAlertDetail } from "@/lib/seo/alerts/types";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { sameUrl } from "@/lib/seo/audit/checks-logic-pages-c";
import { allowedHostsForSite, runPagePreflight, type PreflightOptions } from "./preflight";
import type { BlockerItem, PreflightReport, PublicationBlockersReport } from "./types";

export interface EvaluateBlockersOptions {
  /** Rapport preflight déjà calculé (prioritaire sur `runPreflight`). */
  preflight?: PreflightReport | null;
  /** Exécute `runPagePreflight` si aucun rapport `preflight` n'est fourni. Défaut : false. */
  runPreflight?: boolean;
  /** Options transmises à `runPagePreflight` lorsque `runPreflight: true`. */
  preflightOptions?: PreflightOptions;
  /** Identifiants de contrôles d'audit (`checkId`) explicitement corrigés par la PR en cours. */
  fixesCheckIds?: readonly string[];
  /** Origine de la recommandation (ex. `"AUDIT"` pour une PR correctrice issue d'un audit). */
  recommendationSource?: string;
  /** Alias de domaines supplémentaires autorisés pour la correspondance d'URL. */
  domainAliases?: readonly string[];
}

interface ParsedUrlKey {
  host: string;
  path: string;
  search: string;
}

function parseUrlForMatch(raw: string, primaryOrigin: string): ParsedUrlKey | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let u: URL;
  try {
    u = trimmed.startsWith("/") ? new URL(trimmed, primaryOrigin) : new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = normalizeHost(u.hostname);
  if (!host) return null;
  const path = u.pathname.replace(/\/+$/, "") || "/";
  return { host, path, search: u.search };
}

/**
 * Comparaison robuste d'une URL candidate avec `targetUrl` pour un site donné :
 * tolère les variations de barre finale, protocole http/https, `www.`, et alias de domaine autorisés.
 */
export function urlsMatchForSite(
  candidateRaw: string,
  targetUrl: string,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): boolean {
  const candidate = candidateRaw.trim();
  if (!candidate) return false;
  if (sameUrl(candidate, targetUrl)) return true;

  const a = parseUrlForMatch(candidate, primaryOrigin);
  const b = parseUrlForMatch(targetUrl, primaryOrigin);
  if (!a || !b) return false;
  if (a.path !== b.path || a.search !== b.search) return false;
  if (a.host === b.host) return true;
  return allowedHosts.has(a.host) && allowedHosts.has(b.host);
}

function resolveTargetUrl(targetUrl: string, primaryOrigin: string): string {
  const trimmed = targetUrl.trim();
  try {
    const u = trimmed.startsWith("/") ? new URL(trimmed, primaryOrigin) : new URL(trimmed);
    u.hash = "";
    return u.href;
  } catch {
    return trimmed;
  }
}

interface AlertDetailExtracted {
  page: string | null;
  itemUrls: string[];
}

/** Extrait les URLs de `SeoAlert.detail` (format standard `AlertDetail` + repli tolérant si `pageUrl` brut présent). */
function extractAlertUrls(rawDetail: string | null | undefined): AlertDetailExtracted {
  const parsed = parseAlertDetail(rawDetail);
  const itemUrls: string[] = [];
  let page: string | null = parsed.page?.trim() || null;

  if (parsed.items) {
    for (const item of parsed.items) {
      const label = item.label.trim();
      if (label) itemUrls.push(label);
    }
  }

  if (!page && itemUrls.length === 0 && rawDetail) {
    try {
      const raw: unknown = JSON.parse(rawDetail);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const obj = raw as Record<string, unknown>;
        const rawPage = typeof obj.page === "string" ? obj.page : typeof obj.pageUrl === "string" ? obj.pageUrl : null;
        if (rawPage && rawPage.trim()) page = rawPage.trim();
        if (Array.isArray(obj.items)) {
          for (const it of obj.items) {
            if (it && typeof it === "object" && typeof (it as { label?: unknown }).label === "string") {
              const label = ((it as { label: string }).label).trim();
              if (label) itemUrls.push(label);
            }
          }
        }
      }
    } catch {
      /* JSON invalide ignoré */
    }
  }

  return { page, itemUrls };
}

/** Recherche bornée des `AuditPage` d'un audit correspondant à `targetUrl` (insensible au protocole, `www.`, slash final, alias). */
async function findMatchingAuditPageIds(
  auditId: string,
  resolvedTargetUrl: string,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): Promise<number[]> {
  const targetKey = parseUrlForMatch(resolvedTargetUrl, primaryOrigin);
  if (!targetKey) return [];

  let candidates: Array<{ id: number | bigint; url: string; finalUrl: string | null }>;
  if (targetKey.path !== "/") {
    const pathNeedle = targetKey.path.toLowerCase();
    candidates = await prisma.$queryRaw<Array<{ id: number | bigint; url: string; finalUrl: string | null }>>`
      SELECT id, url, finalUrl FROM "AuditPage"
      WHERE "auditId" = ${auditId}
        AND (instr(lower("url"), ${pathNeedle}) > 0 OR instr(lower(coalesce("finalUrl", '')), ${pathNeedle}) > 0)
    `;
  } else {
    const maxHostLen = Math.max(...[...allowedHosts].map((h) => h.length), targetKey.host.length, 1);
    const maxRootLen = "https://www.".length + maxHostLen + ":65535/".length + targetKey.search.length + 16;
    candidates = await prisma.$queryRaw<Array<{ id: number | bigint; url: string; finalUrl: string | null }>>`
      SELECT id, url, finalUrl FROM "AuditPage"
      WHERE "auditId" = ${auditId}
        AND (length("url") <= ${maxRootLen} OR ("finalUrl" IS NOT NULL AND length("finalUrl") <= ${maxRootLen}))
    `;
  }

  const matchedIds: number[] = [];
  for (const row of candidates) {
    if (
      urlsMatchForSite(row.url, resolvedTargetUrl, primaryOrigin, allowedHosts) ||
      (row.finalUrl !== null && urlsMatchForSite(row.finalUrl, resolvedTargetUrl, primaryOrigin, allowedHosts))
    ) {
      matchedIds.push(Number(row.id));
    }
  }
  return matchedIds;
}

/**
 * Évalue tous les blocages techniques ouverts sur `targetUrl` avant mise en ligne (lecture seule Prisma).
 */
export async function evaluatePublicationBlockers(
  siteId: string,
  targetUrl: string,
  opts: EvaluateBlockersOptions = {},
): Promise<PublicationBlockersReport> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, scope: true, scopeValue: true },
  });
  if (!site) throw notFound("Site");

  const primaryHost = normalizeHost(site.domain);
  const primaryOrigin = `https://${primaryHost || "site.invalid"}/`;
  const allowedHosts = allowedHostsForSite(site, opts.domainAliases);
  const resolvedTargetUrl = resolveTargetUrl(targetUrl, primaryOrigin);

  const fixesSet = new Set(
    (opts.fixesCheckIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0),
  );
  const isAuditFixPr = opts.recommendationSource === "AUDIT";

  const preflight: PreflightReport | null =
    opts.preflight !== undefined
      ? opts.preflight
      : opts.runPreflight
        ? await runPagePreflight(site, resolvedTargetUrl, {
            ...opts.preflightOptions,
            domainAliases: opts.preflightOptions?.domainAliases ?? opts.domainAliases,
          })
        : null;
  const hasPreflight = preflight !== null;

  const blockers: BlockerItem[] = [];
  const warnings: BlockerItem[] = [];
  const resolvedByPr: BlockerItem[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (target: BlockerItem[], item: BlockerItem): void => {
    const key = `${item.source}\u0000${item.severity}\u0000${item.code}\u0000${item.pageUrl ?? ""}\u0000${item.message}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    target.push(item);
  };

  // ───────── 1 & 2. Dernier audit SUCCESS non purgé : AuditIssue + AuditStructuredIssue ─────────
  const latestAudit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });

  if (latestAudit) {
    const matchedPageIds = await findMatchingAuditPageIds(
      latestAudit.id,
      resolvedTargetUrl,
      primaryOrigin,
      allowedHosts,
    );

    const [auditIssues, structuredIssues] = await Promise.all([
      prisma.auditIssue.findMany({
        where: {
          auditId: latestAudit.id,
          severity: { in: ["ERROR", "WARNING"] },
          OR: [
            { pageId: null },
            ...(matchedPageIds.length > 0 ? [{ pageId: { in: matchedPageIds } }] : []),
          ],
        },
        select: {
          id: true,
          checkId: true,
          pageId: true,
          severity: true,
          page: { select: { url: true } },
        },
        orderBy: { id: "asc" },
      }),
      matchedPageIds.length > 0
        ? prisma.auditStructuredIssue.findMany({
            where: {
              auditId: latestAudit.id,
              pageId: { in: matchedPageIds },
              severity: { in: ["error", "warning"] },
            },
            select: {
              id: true,
              type: true,
              property: true,
              severity: true,
              code: true,
              message: true,
              page: { select: { url: true } },
            },
            orderBy: { id: "asc" },
          })
        : Promise.resolve([]),
    ]);

    // 1. AuditIssue
    for (const issue of auditIssues) {
      const def = getCheck(issue.checkId);
      if (def?.informational) continue;

      const isSiteLevel = issue.pageId === null;
      if (isSiteLevel) {
        if (issue.severity !== "ERROR") continue;
        if (def && def.scope !== "site") continue;
        const item: BlockerItem = {
          source: "audit_issue",
          severity: "error",
          code: issue.checkId,
          message: def ? `${def.label} (problème au niveau du site).` : `Problème d'audit bloquant (site) : ${issue.checkId}.`,
        };
        if (fixesSet.has(issue.checkId)) {
          pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
        } else {
          pushUnique(blockers, item);
        }
        continue;
      }

      const pageUrl = issue.page?.url ?? resolvedTargetUrl;
      if (issue.severity === "WARNING") {
        pushUnique(warnings, {
          source: "audit_issue",
          severity: "warning",
          code: issue.checkId,
          message: def ? def.label : `Avertissement d'audit : ${issue.checkId}.`,
          pageUrl,
        });
        continue;
      }

      const item: BlockerItem = {
        source: "audit_issue",
        severity: "error",
        code: issue.checkId,
        message: def ? def.label : `Problème d'audit bloquant : ${issue.checkId}.`,
        pageUrl,
      };
      const ignoredByExplicitFix = fixesSet.has(issue.checkId);
      const ignoredByAuditPr = fixesSet.size === 0 && isAuditFixPr && hasPreflight;
      if (ignoredByExplicitFix || ignoredByAuditPr) {
        pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
      } else {
        pushUnique(blockers, item);
      }
    }

    // 2. AuditStructuredIssue
    for (const sIssue of structuredIssues) {
      const code =
        sIssue.code.trim() ||
        `structured:${sIssue.type}${sIssue.property ? `:${sIssue.property}` : ""}`;
      const pageUrl = sIssue.page.url;
      if (sIssue.severity === "warning") {
        pushUnique(warnings, {
          source: "structured_issue",
          severity: "warning",
          code,
          message: sIssue.message || `Avertissement de données structurées (${sIssue.type}).`,
          pageUrl,
        });
        continue;
      }

      const item: BlockerItem = {
        source: "structured_issue",
        severity: "error",
        code,
        message: sIssue.message || `Erreur de données structurées (${sIssue.type}).`,
        pageUrl,
      };
      const rawCode = sIssue.code.trim();
      const ignoredByExplicitFix =
        fixesSet.has(code) || (rawCode !== "" && fixesSet.has(`schema-${rawCode}`));
      const ignoredByAuditPr = fixesSet.size === 0 && isAuditFixPr && hasPreflight;
      if (ignoredByExplicitFix || ignoredByAuditPr) {
        pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
      } else {
        pushUnique(blockers, item);
      }
    }
  }

  // ───────── 3. SeoAlert ouvertes (OPEN / SEEN) bloquantes ─────────
  const openAlerts = await prisma.seoAlert.findMany({
    where: {
      siteId,
      status: { in: ["OPEN", "SEEN"] },
      kind: { in: ["page_error", "new_blocking_issue"] },
    },
    select: {
      id: true,
      kind: true,
      subject: true,
      title: true,
      detail: true,
      severity: true,
      status: true,
    },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
  });

  for (const alert of openAlerts) {
    const { page, itemUrls } = extractAlertUrls(alert.detail);

    if (alert.kind === "page_error") {
      const candidates = [page, alert.subject].filter((v): v is string => Boolean(v && v.trim()));
      const matched = candidates.find((c) => urlsMatchForSite(c, resolvedTargetUrl, primaryOrigin, allowedHosts));
      if (!matched) continue;
      pushUnique(blockers, {
        source: "seo_alert",
        severity: "error",
        code: "page_error",
        message: alert.title,
        pageUrl: matched,
      });
      continue;
    }

    if (alert.kind === "new_blocking_issue") {
      const checkDef = getCheck(alert.subject);
      const isSiteCheck = checkDef?.scope === "site";
      const urlCandidates = [...(page ? [page] : []), ...itemUrls];

      let matchedPageUrl: string | undefined;
      let applies = false;

      if (urlCandidates.length > 0) {
        const matched = urlCandidates.find((c) => urlsMatchForSite(c, resolvedTargetUrl, primaryOrigin, allowedHosts));
        if (matched) {
          applies = true;
          matchedPageUrl = matched;
        } else if (isSiteCheck) {
          applies = true;
        }
      } else if (isSiteCheck || !checkDef) {
        // Alerte site-level sans pageUrl spécifique (ex. robots-blocks-all).
        applies = true;
      }

      if (!applies) continue;

      const item: BlockerItem = {
        source: "seo_alert",
        severity: "error",
        code: `new_blocking_issue:${alert.subject}`,
        message: alert.title,
        ...(matchedPageUrl ? { pageUrl: matchedPageUrl } : {}),
      };
      const ignoredByExplicitFix = fixesSet.has(alert.subject);
      const ignoredByAuditPr = fixesSet.size === 0 && isAuditFixPr && hasPreflight && !isSiteCheck;
      if (ignoredByExplicitFix || ignoredByAuditPr) {
        pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
      } else {
        pushUnique(blockers, item);
      }
    }
  }

  // ───────── 4. Constats du PreflightReport ─────────
  if (preflight) {
    for (const check of preflight.checks) {
      if (check.status === "error") {
        pushUnique(blockers, {
          source: "preflight",
          severity: "error",
          code: check.id,
          message: check.message,
          pageUrl: preflight.url,
        });
      } else if (check.status === "warn") {
        pushUnique(warnings, {
          source: "preflight",
          severity: "warning",
          code: check.id,
          message: check.message,
          pageUrl: preflight.url,
        });
      }
    }
  }

  return {
    blocked: blockers.length > 0,
    blockers,
    warnings,
    resolvedByPr,
  };
}
