/**
 * Évaluateur de blocages avant mise en ligne d'une page web / PR GitHub.
 *
 * Service en LECTURE SEULE sur Prisma (aucune écriture en base, aucun appel WordPress ni DataForSEO).
 * Agrège :
 *  1. les `AuditIssue` (severity = "ERROR") du dernier `SiteAudit` SUCCESS non purgé (sur la page + scope = "site") ;
 *  2. les `AuditStructuredIssue` (severity = "error") du dernier audit sur la page ;
 *  3. les `SeoAlert` ouvertes (`OPEN` | `SEEN`) bloquantes (`page_error`, `new_blocking_issue`) visant la page ou le site ;
 *  4. les erreurs/avertissements du `PreflightReport` (fourni ou exécuté via `runPreflight`) ;
 *  5. le dernier relevé d'originalité du texte de la page, en avertissement seulement.
 *
 * Un constat enregistré ne cesse de bloquer que dans trois cas, toujours contrôle par contrôle (jamais « toute la page ») :
 *  - la PR déclare le corriger (`fixesCheckIds`) : il passe dans `resolvedByPr` ;
 *  - le preflight vient de revérifier exactement ce point et il est bon (`RECHECKED_BY_PREFLIGHT`) : il passe dans `warnings`, ou dans
 *    `resolvedByPr` si la PR est issue d'un audit ;
 *  - l'audit a plus de 14 jours : il passe dans `warnings`, à revérifier.
 */
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { normalizeHost } from "@/lib/search";
import { parseAlertDetail } from "@/lib/seo/alerts/types";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { STRUCTURED_KIND_CHECK, type StructuredKind } from "@/lib/seo/audit/structured-types";
import { contentHashOfHtml } from "@/lib/seo/originality/fingerprint";
import { allowedHostsForSite, runPagePreflight, type PreflightOptions } from "./preflight";
import type { BlockerItem, PreflightCheckId, PreflightReport, PublicationBlockersReport } from "./types";
import { pageUrlParts } from "./url-compare";

/** Au-delà, un constat d'audit ne bloque plus seul : la page a pu changer depuis. */
export const STALE_AUDIT_DAYS = 14;
const DAY_MS = 86_400_000;

/**
 * Contrôles d'audit que le preflight refait réellement sur la page. Un constat n'est levé que si TOUS les contrôles cités sont en
 * « pass » et complets. Un contrôle d'audit absent de cette table (titre, contenu mixte, données structurées…) n'est jamais levé ainsi.
 */
export const RECHECKED_BY_PREFLIGHT: Readonly<Record<string, readonly PreflightCheckId[]>> = {
  "page-http-4xx": ["http_status"],
  "page-http-5xx": ["http_status"],
  "page-no-response": ["http_status"],
  "redirect-loop": ["http_status"],
  "redirect-to-error": ["http_status"],
  "sitemap-url-error": ["http_status"],
  "sitemap-url-noindex": ["noindex_meta", "noindex_header"],
  "robots-blocks-all": ["robots_txt"],
  "robots-blocks-important-page": ["robots_txt"],
  "canonical-to-error": ["canonical"],
  "canonical-to-noindex": ["canonical"],
  "internal-link-broken": ["internal_links"],
  "hreflang-invalid-code": ["hreflang"],
  "hreflang-no-return": ["hreflang"],
  "hreflang-target-error": ["hreflang"],
  "hreflang-target-noindex": ["hreflang"],
};

/** Contrôles d'audit qui décrivent la même panne qu'une alerte `page_error` : la page ne répond pas normalement. */
const PAGE_ERROR_CHECKS = ["page-http-4xx", "page-http-5xx", "page-no-response", "sitemap-url-error"];

/** Documents rédigés examinés au plus pour retrouver celui de la page. */
const MAX_ORIGINALITY_DOCUMENTS = 500;

export interface EvaluateBlockersOptions {
  /** Rapport preflight déjà calculé (prioritaire sur `runPreflight`). */
  preflight?: PreflightReport | null;
  /** Exécute `runPagePreflight` si aucun rapport `preflight` n'est fourni. Défaut : false. */
  runPreflight?: boolean;
  /** Options transmises à `runPagePreflight` lorsque `runPreflight: true`. */
  preflightOptions?: PreflightOptions;
  /** Adresse de production de la page quand `targetUrl` est une préversion : les constats enregistrés portent sur elle. */
  publicUrl?: string;
  /**
   * Identifiants de contrôles d'audit (`checkId`) explicitement corrigés par la PR en cours. `page_error` déclare la correction de
   * l'alerte « page en erreur » ; elle n'est admise que si un contrôle le confirme (preflight vert, ou portant sur la préversion).
   */
  fixesCheckIds?: readonly string[];
  /** Origine de la recommandation (ex. `"AUDIT"` pour une PR correctrice issue d'un audit). */
  recommendationSource?: string;
  /** Alias de domaines supplémentaires autorisés pour la correspondance d'URL. */
  domainAliases?: readonly string[];
  /** La préversion de la PR a déjà été contrôlée avec succès par ailleurs (test d'intégration `smoke.mjs`). */
  previewValidated?: boolean;
  /** Horloge (ancienneté de l'audit). Défaut : maintenant. */
  now?: Date;
}

/**
 * Comparaison robuste d'une URL candidate avec `targetUrl` pour un site donné : tolère les variations de barre finale, de protocole
 * http/https, de `www.`, de paramètres de suivi (`utm_*`, `gclid`, `fbclid`) et d'alias de domaine autorisés.
 */
export function urlsMatchForSite(
  candidateRaw: string,
  targetUrl: string,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): boolean {
  const a = pageUrlParts(candidateRaw, primaryOrigin);
  const b = pageUrlParts(targetUrl, primaryOrigin);
  if (!candidateRaw.trim() || !a || !b) return false;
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
  /** Code HTTP constaté (alerte `page_error`). */
  httpStatus: number | null;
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

  const after = Number(parsed.after);
  return { page, itemUrls, httpStatus: Number.isInteger(after) && after > 0 ? after : null };
}

/** Recherche bornée des `AuditPage` d'un audit correspondant à `targetUrl` (insensible au protocole, `www.`, slash final, alias). */
async function findMatchingAuditPageIds(
  auditId: string,
  resolvedTargetUrl: string,
  primaryOrigin: string,
  allowedHosts: ReadonlySet<string>,
): Promise<number[]> {
  const targetKey = pageUrlParts(resolvedTargetUrl, primaryOrigin);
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

/** Contrôle du catalogue d'audit correspondant à un code de données structurées (« required-missing:Product.name »), ou null. */
function structuredCheckId(code: string): string | null {
  return STRUCTURED_KIND_CHECK[code.split(":")[0] as StructuredKind] ?? null;
}

/** Vrai si le preflight a refait ce contrôle d'audit, en entier, et l'a trouvé bon. */
function recheckedAndGreen(preflight: PreflightReport | null, checkId: string): boolean {
  const ids = Object.hasOwn(RECHECKED_BY_PREFLIGHT, checkId) ? RECHECKED_BY_PREFLIGHT[checkId] : undefined;
  if (!preflight || !ids) return false;
  return ids.every((id) => {
    const check = preflight.checks.find((c) => c.id === id);
    if (!check || check.status !== "pass" || check.details?.truncated === true) return false;
    // « Tout le site bloqué » : que cette page soit autorisée ne suffit pas.
    return checkId !== "robots-blocks-all" || check.details?.blocksAll === false;
  });
}

/** Avertissements d'originalité du texte rédigé pour cette page : relevé faible, ou périmé parce que le texte a changé depuis. */
async function originalityWarnings(
  siteId: string,
  pageUrl: string,
  matches: (candidate: string) => boolean,
): Promise<BlockerItem[]> {
  const lastSegment = pageUrlParts(pageUrl)?.path.split("/").pop() || null;
  const documents = await prisma.seoWritingDocument.findMany({
    where: {
      siteId,
      seoOriginalityRuns: { some: {} },
      OR: [{ sourceUrl: { not: null } }, ...(lastSegment ? [{ slug: lastSegment }] : [])],
    },
    select: { id: true, title: true, keyword: true, sourceUrl: true, slug: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: MAX_ORIGINALITY_DOCUMENTS,
  });
  const document =
    documents.find((d) => d.sourceUrl && matches(d.sourceUrl)) ??
    documents.find((d) => !d.sourceUrl && lastSegment !== null && d.slug === lastSegment);
  if (!document) return [];

  const current = await prisma.seoWritingDocument.findUnique({
    where: { id: document.id },
    select: { content: true, seoOriginalityRuns: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const run = current?.seoOriginalityRuns[0];
  if (!current || !run) return [];

  const name = `« ${(document.title || document.keyword).slice(0, 80)} »`;
  const item = { source: "preflight", severity: "warning", pageUrl, observedAt: run.createdAt.toISOString() } as const;
  if (run.contentHash !== contentHashOfHtml(current.content)) {
    return [{ ...item, code: "originality_stale", message: `Le relevé d'originalité du texte ${name} est périmé : le texte a changé depuis.` }];
  }
  if (run.level === "low") {
    return [{ ...item, code: "originality_low", message: `Originalité faible du texte ${name} (score ${run.score}/100).` }];
  }
  return [];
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
  const now = opts.now ?? new Date();

  const fixesSet = new Set(
    (opts.fixesCheckIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0),
  );
  const publicUrlOption = opts.publicUrl ?? opts.preflightOptions?.publicUrl;
  const readUrl = resolveTargetUrl(targetUrl, primaryOrigin);

  const preflight: PreflightReport | null =
    opts.preflight !== undefined
      ? opts.preflight
      : opts.runPreflight
        ? await runPagePreflight(site, readUrl, {
            ...opts.preflightOptions,
            publicUrl: publicUrlOption,
            domainAliases: opts.preflightOptions?.domainAliases ?? opts.domainAliases,
          })
        : null;
  // Adresse de production : c'est elle que connaissent les audits et les alertes, même quand le contrôle a porté sur une préversion.
  const resolvedTargetUrl = resolveTargetUrl(publicUrlOption ?? preflight?.publicUrl ?? targetUrl, primaryOrigin);
  const matchesTarget = (candidate: string): boolean =>
    urlsMatchForSite(candidate, resolvedTargetUrl, primaryOrigin, allowedHosts);
  /** Rapport utilisable pour lever un constat : il doit porter sur cette page, et non sur une autre. */
  const ownPreflight = preflight && matchesTarget(preflight.publicUrl ?? preflight.url) ? preflight : null;
  /** Preuve que la page répond une fois la PR en place : contrôle HTTP vert, ou contrôle fait sur la préversion. */
  const pageProven =
    opts.previewValidated === true ||
    (ownPreflight !== null &&
      (ownPreflight.publicUrl !== undefined || ownPreflight.checks.some((c) => c.id === "http_status" && c.status === "pass")));

  const declaredFixed = (checkId: string): boolean =>
    fixesSet.has(checkId) || (pageProven && fixesSet.has("page_error") && PAGE_ERROR_CHECKS.includes(checkId));
  const pageErrorDeclaredFixed = (httpStatus: number | null): boolean =>
    fixesSet.has("page_error") ||
    (httpStatus !== null && httpStatus >= 500 && fixesSet.has("page-http-5xx")) ||
    (httpStatus !== null && httpStatus >= 400 && httpStatus < 500 && fixesSet.has("page-http-4xx"));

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

  /** Range un constat bloquant enregistré (audit ou alerte d'audit) selon ce qu'on sait de son état actuel. */
  const fileFinding = (item: BlockerItem, checkId: string | null, stale: boolean): void => {
    if (checkId !== null && declaredFixed(checkId)) {
      pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
    } else if (checkId !== null && recheckedAndGreen(ownPreflight, checkId)) {
      if (opts.recommendationSource === "AUDIT") pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
      else {
        pushUnique(warnings, {
          ...item,
          severity: "warning",
          message: `${item.message.replace(/\.$/, "")} : constat ancien, le contrôle refait à l'instant est bon.`,
        });
      }
    } else if (stale) {
      const date = item.observedAt ? ` le ${item.observedAt.slice(0, 10).split("-").reverse().join("/")}` : "";
      pushUnique(warnings, {
        ...item,
        severity: "warning",
        message: `${item.message.replace(/\.$/, "")} : relevé${date}, il y a plus de ${STALE_AUDIT_DAYS} jours, à revérifier.`,
      });
    } else {
      pushUnique(blockers, item);
    }
  };

  // ───────── 1 & 2. Dernier audit SUCCESS non purgé : AuditIssue + AuditStructuredIssue ─────────
  const latestAudit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true, queuedAt: true, startedAt: true, finishedAt: true },
  });
  const isStale = (date: Date): boolean => now.getTime() - date.getTime() > STALE_AUDIT_DAYS * DAY_MS;
  const auditDate = latestAudit ? (latestAudit.finishedAt ?? latestAudit.startedAt ?? latestAudit.queuedAt) : null;
  const auditStale = auditDate !== null && isStale(auditDate);
  const observedAt = auditDate?.toISOString();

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
          observedAt,
        };
        fileFinding(item, issue.checkId, auditStale);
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
          observedAt,
        });
        continue;
      }

      const item: BlockerItem = {
        source: "audit_issue",
        severity: "error",
        code: issue.checkId,
        message: def ? def.label : `Problème d'audit bloquant : ${issue.checkId}.`,
        pageUrl,
        observedAt,
      };
      fileFinding(item, issue.checkId, auditStale);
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
          observedAt,
        });
        continue;
      }

      const item: BlockerItem = {
        source: "structured_issue",
        severity: "error",
        code,
        message: sIssue.message || `Erreur de données structurées (${sIssue.type}).`,
        pageUrl,
        observedAt,
      };
      // La PR peut déclarer le constat précis ou le contrôle du catalogue qui le porte (« schema-required-missing »).
      fileFinding(item, fixesSet.has(code) ? code : structuredCheckId(code), auditStale);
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
      lastSeenAt: true,
    },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
  });

  for (const alert of openAlerts) {
    const { page, itemUrls, httpStatus } = extractAlertUrls(alert.detail);

    if (alert.kind === "page_error") {
      const candidates = [page, alert.subject].filter((v): v is string => Boolean(v && v.trim()));
      const matched = candidates.find(matchesTarget);
      if (!matched) continue;
      const item: BlockerItem = {
        source: "seo_alert",
        severity: "error",
        code: "page_error",
        message: alert.title,
        pageUrl: matched,
        observedAt: alert.lastSeenAt.toISOString(),
      };
      // Sans cette exception, la PR qui répare la page resterait bloquée par la panne qu'elle répare.
      if (pageProven && pageErrorDeclaredFixed(httpStatus)) pushUnique(resolvedByPr, { ...item, ignoredByFix: true });
      else pushUnique(blockers, item);
      continue;
    }

    if (alert.kind === "new_blocking_issue") {
      const checkDef = getCheck(alert.subject);
      const isSiteCheck = checkDef?.scope === "site";
      const urlCandidates = [...(page ? [page] : []), ...itemUrls];

      let matchedPageUrl: string | undefined;
      let applies = false;

      if (urlCandidates.length > 0) {
        const matched = urlCandidates.find(matchesTarget);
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
        // Cette alerte répète le dernier audit : elle a son âge (sa propre date est rafraîchie à chaque passage du moteur d'alertes).
        observedAt: observedAt ?? alert.lastSeenAt.toISOString(),
      };
      fileFinding(item, alert.subject, isStale(auditDate ?? alert.lastSeenAt));
    }
  }

  // ───────── 4. Constats du PreflightReport ─────────
  if (preflight) {
    const pageUrl = preflight.publicUrl ?? preflight.url;
    for (const check of preflight.checks) {
      const inconclusive = check.inconclusive ? { inconclusive: true as const } : {};
      if (check.status === "error") {
        pushUnique(blockers, {
          source: "preflight",
          severity: "error",
          code: check.id,
          message: check.message,
          pageUrl,
          ...inconclusive,
        });
      } else if (check.status === "warn") {
        pushUnique(warnings, {
          source: "preflight",
          severity: "warning",
          code: check.id,
          message: check.message,
          pageUrl,
          ...inconclusive,
        });
      }
    }
  }

  // ───────── 5. Originalité du texte de la page (jamais bloquante) ─────────
  for (const item of await originalityWarnings(siteId, resolvedTargetUrl, matchesTarget)) pushUnique(warnings, item);

  return {
    blocked: blockers.length > 0,
    inconclusive: blockers.length > 0 && blockers.every((b) => b.inconclusive === true),
    ...(auditDate
      ? {
          audit: {
            date: auditDate.toISOString(),
            ageDays: Math.max(0, Math.floor((now.getTime() - auditDate.getTime()) / DAY_MS)),
            stale: auditStale,
          },
        }
      : {}),
    blockers,
    warnings,
    resolvedByPr,
  };
}
