import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { sharedGscClient, type GscClient } from "@/lib/gsc";
import { createGuardedFetcher, isBlockedAddress } from "../audit/fetch-guard";
import { createRobotsAccess, loadRobots } from "../audit/robots";
import { extractHtml } from "../audit/crawl-html";
import { createUrlNormalizer } from "../audit/crawl-url";
import { extrairePage } from "../page-live/extract";
import { enregistrerInstantane } from "../page-live/snapshots";
import {
  domainAliasesFor,
  domainePrincipal,
} from "../superviseur/blog/site-profiles";
import {
  claimWatchedPages,
  recordWatchedPage,
  releaseWatchedPages,
  reschedulePageWatch,
  seedWatchedPages,
  watchedSiteUrl,
  type WatchObservation,
  emptyPageProbeReason,
} from "./page-watch";

export function collectionPageFacts(
  html: string,
  url: string,
  headers: Record<string, string> = {},
) {
  const host = new URL(url).hostname;
  const facts = extractHtml({
    html,
    pageUrl: url,
    headers,
    normalize: createUrlNormalizer({ stripParams: [] }),
    inScope: (raw) => {
      try {
        return new URL(raw).hostname === host;
      } catch {
        return false;
      }
    },
  });
  return {
    title: facts.title,
    h1: facts.h1,
    h1Count: facts.h1Count,
    description: facts.metaDescription,
    canonical: facts.canonical,
    noindex: facts.noindex,
    lang: facts.lang,
    hreflang: facts.hreflang,
    contentHash: facts.contentHash,
  };
}

export function collectionSiteUrl(domain: string, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw, `https://${domain}/`);
  } catch {
    throw new HttpError(400, "URL illisible.");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname.replace(/^www\./, "") !== domain.replace(/^www\./, "")
  )
    throw new HttpError(400, "Une URL HTTPS du site est requise.");
  url.hash = "";
  return url;
}

/**
 * URL of a robot hit as counted for the site, or null when the hit must be left out.
 * The log forwarder knows every host of a site, former ones included, while the site record holds one domain.
 * Around a domain change the two disagree for a while: a hit on the domain in force is kept even if the record
 * still holds the former one, and a hit on any other known host of the same site (a former address, which only
 * redirects) is left out. Refusing the batch instead would stall the forwarder for every site, since it replays
 * the same batch until it is accepted. A host unknown for the site is still refused.
 */
export function robotEventUrl(siteDomain: string, raw: string): URL | null {
  try {
    return collectionSiteUrl(siteDomain, raw);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const inForce = domainePrincipal(siteDomain);
    for (const known of domainAliasesFor(siteDomain)) {
      try {
        const url = collectionSiteUrl(known, raw);
        return known === inForce ? url : null;
      } catch (other) {
        if (!(other instanceof HttpError)) throw other;
      }
    }
    throw error;
  }
}

/** Google only exposes the indexed snapshot. This deliberately does not call the Indexing API. */
export async function inspectIndexedUrl(
  site: { domain: string; gscProperty: string | null },
  raw: string,
  client: GscClient | null = sharedGscClient(),
) {
  if (!client || !site.gscProperty)
    throw new HttpError(
      409,
      "Connectez une propriété Search Console pour inspecter sa version indexée.",
    );
  const url = collectionSiteUrl(site.domain, raw);
  const response = await client.request<{
    inspectionResult?: { indexStatusResult?: Record<string, unknown> };
  }>(
    "POST",
    "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
    {
      inspectionUrl: url.href,
      siteUrl: site.gscProperty,
      languageCode: "fr-FR",
    },
  );
  const result = response.inspectionResult?.indexStatusResult;
  if (!result)
    throw new Error("Google n’a pas fourni de résultat d’inspection.");
  const fields = [
    "verdict",
    "coverageState",
    "robotsTxtState",
    "indexingState",
    "lastCrawlTime",
    "pageFetchState",
    "googleCanonical",
    "userCanonical",
  ];
  return {
    url: url.href,
    observedAt: new Date().toISOString(),
    version: "GOOGLE_INDEXED_SNAPSHOT",
    ...Object.fromEntries(
      fields.map((key) => [
        key,
        typeof result[key] === "string"
          ? (result[key] as string).slice(0, 2000)
          : null,
      ]),
    ),
  };
}

/** Durable per-URL selection, at most five serial checks, with robots, leases and daily quota. */
export async function probeTrackedPages(
  site: {
    id: string;
    domain: string;
  },
  payload: Record<string, unknown>,
  signal: AbortSignal,
  deps: { sleep?: (ms: number) => Promise<void> } = {},
) {
  const supplied = Array.isArray(payload.urls)
    ? payload.urls.filter((x): x is string => typeof x === "string")
    : [];
  for (const url of supplied) watchedSiteUrl(site.domain, url);
  signal.throwIfAborted();
  await seedWatchedPages(site, supplied);
  const claims = await claimWatchedPages(site.id);
  const userAgent = "MissionControlAudit/1.0";
  const guard = createGuardedFetcher({
    domain: site.domain,
    userAgent,
    defaultTimeoutMs: 10000,
    totalTimeoutMs: 15000,
  });
  const rows: (WatchObservation & Record<string, unknown>)[] = [];
  let renderer: import("../audit/crawl-types").PageRenderer | null = null;
  try {
    const robotsLoad = claims.length
      ? await loadRobots(guard, `https://${site.domain}/`)
      : null;
    const robots = createRobotsAccess(robotsLoad?.parsed ?? null);
    if (payload.renderJavaScript === true && claims.length) {
      const { resolveChromiumPath } = await import("../audit/render-path");
      const executablePath = resolveChromiumPath();
      if (!executablePath)
        throw new Error(
          "Chromium n’est pas disponible pour vérifier le rendu JavaScript.",
        );
      const { createPageRenderer } = await import("../audit/render");
      renderer = createPageRenderer({
        executablePath,
        guard,
        domain: site.domain,
        userAgent,
        bot: "MOBILE",
      });
    }
    for (const claim of claims) {
      const url = claim.url;
      signal.throwIfAborted();
      if (robotsLoad?.fetchError || robotsLoad?.isHtml) {
        const skipped = { url, skipped: "ROBOTS_UNAVAILABLE" };
        rows.push(skipped);
        await recordWatchedPage(claim, skipped);
        continue;
      }
      if (!robots.isAllowed(url)) {
        const skipped = { url, skipped: "ROBOTS_DISALLOW" };
        rows.push(skipped);
        await recordWatchedPage(claim, skipped);
        continue;
      }
      const delay = Math.max(1000, (robots.crawlDelay ?? 1) * 1000);
      if (delay > 30000) {
        const skipped = { url, skipped: "ROBOTS_CRAWL_DELAY" };
        rows.push(skipped);
        await recordWatchedPage(claim, skipped);
        continue;
      }
      try {
        await (
          deps.sleep ??
          ((ms: number) =>
            new Promise<void>((resolve) => setTimeout(resolve, ms)))
        )(delay);
        signal.throwIfAborted();
        const response = await guard.fetchFollow({ url, maxBytes: 300000 });
        const html = response.response.body.toString("utf8");
        const conversionSelectors = Array.isArray(payload.conversionSelectors)
          ? payload.conversionSelectors
              .filter((value): value is string => typeof value === "string")
              .slice(0, 10)
          : [];
        const rendered = renderer
          ? await renderer.render(url, {
              timeoutMs: 15000,
              inspectExperience: true,
              conversionSelectors,
            })
          : null;
        const htmlFacts = collectionPageFacts(
          html,
          response.finalUrl,
          response.response.headers,
        );
        const renderedFacts = rendered
          ? collectionPageFacts(
              rendered.html,
              rendered.finalUrl,
              response.response.headers,
            )
          : null;
        const observation = {
          url,
          status: response.response.status,
          finalUrl: response.finalUrl,
          truncated: response.response.truncated,
          htmlFacts,
          renderedFacts,
          mobileExperience: rendered?.experience ?? null,
          findings: [
            ...(!htmlFacts.title ? ["HTML_TITLE_ABSENT"] : []),
            ...(!htmlFacts.h1 ? ["HTML_H1_ABSENT"] : []),
            ...(htmlFacts.noindex ? ["HTML_NOINDEX"] : []),
            ...(renderedFacts?.noindex && !htmlFacts.noindex
              ? ["JAVASCRIPT_ADDED_NOINDEX"]
              : []),
            ...(renderedFacts && htmlFacts.title && !renderedFacts.title
              ? ["JAVASCRIPT_REMOVED_TITLE"]
              : []),
            ...(renderedFacts && htmlFacts.h1 && !renderedFacts.h1
              ? ["JAVASCRIPT_REMOVED_H1"]
              : []),
            ...(rendered?.experience && rendered.experience.overflowPx > 1
              ? ["MOBILE_HORIZONTAL_OVERFLOW"]
              : []),
            ...(rendered?.experience && rendered.experience.missingTargets > 0
              ? ["CONVERSION_TARGET_MISSING"]
              : []),
            ...(rendered?.experience &&
            rendered.experience.invalidFormActions > 0
              ? ["CONVERSION_FORM_ACTION_INVALID"]
              : []),
            ...(rendered?.experience &&
            rendered.experience.visibleForms >
              rendered.experience.submitControls
              ? ["CONVERSION_SUBMIT_CONTROL_MISSING"]
              : []),
          ],
          htmlSha256: createHash("sha256").update(html).digest("hex"),
          ...(rendered
            ? {
                renderedSha256: createHash("sha256")
                  .update(rendered.html)
                  .digest("hex"),
              }
            : {}),
        };
        rows.push(observation);
        const recorded = await recordWatchedPage(claim, observation);
        // Instantané du texte de la page (pages 2026-12) : meilleur effort, sans effet sur la surveillance.
        if (
          recorded &&
          response.response.status >= 200 &&
          response.response.status < 300
        ) {
          try {
            await enregistrerInstantane({
              siteId: site.id,
              url: claim.url,
              page: extrairePage(
                html,
                response.finalUrl,
                response.response.headers,
              ),
              statut: response.response.status,
            });
          } catch {
            /* un échec d'instantané ne doit jamais perturber la surveillance */
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
        const observation = {
          url,
          error: "Lecture de la page impossible.",
          findings: ["PAGE_FETCH_FAILED"],
        };
        rows.push(observation);
        await recordWatchedPage(claim, observation);
      }
    }
  } finally {
    await renderer?.close();
    await releaseWatchedPages(claims);
    await reschedulePageWatch(site.id);
  }
  return {
    observedAt: new Date().toISOString(),
    pages: rows,
    reason: rows.some((row) => row.status !== undefined)
      ? rows.every((row) => row.status !== undefined)
        ? "MEASUREMENTS_OBTAINED"
        : "PARTIAL_MEASUREMENTS"
      : rows.length
        ? (rows.find((row) => row.skipped)?.skipped ?? "PAGE_FETCH_FAILED")
        : await emptyPageProbeReason(site.id),
    scheduler: { mode: "ADAPTIVE_PER_URL", checked: rows.length },
    limitation: renderer
      ? "Contrôle mobile à 390 pixels, des formulaires et des cibles de conversion configurées sans envoi de données. Le succès d'une conversion réelle exige une mesure analytique."
      : "Le contrôle mobile et les cibles de conversion requièrent le rendu JavaScript et Chromium.",
  };
}
export const robotIngestSchema = z.object({
  siteId: z.string().min(1),
  batchId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  events: z
    .array(
      z.object({
        ip: z.string().max(80),
        url: z.string().max(3000),
        userAgent: z.string().max(500),
        at: z.string().datetime(),
        status: z.number().int().min(100).max(599),
      }),
    )
    .min(1)
    .max(100),
});

export interface RobotDns {
  reverse(ip: string): Promise<string[]>;
  resolve4(host: string): Promise<string[]>;
  resolve6(host: string): Promise<string[]>;
}

/** Reverse + forward confirmation, with label boundaries, not merely a claimed user-agent. */
export async function verifiedGooglebot(
  ip: string,
  userAgent: string,
  dns?: RobotDns,
): Promise<boolean> {
  if (!isIP(ip) || isBlockedAddress(ip) || !/Googlebot\b/i.test(userAgent))
    return false;
  const resolver = dns ?? new Resolver({ timeout: 1500, tries: 1 });
  try {
    const hosts = await resolver.reverse(ip);
    for (const host of hosts.slice(0, 3)) {
      if (!/\.googlebot\.com\.?$/i.test(host)) continue;
      const addresses = await (isIP(ip) === 4
        ? resolver.resolve4(host)
        : resolver.resolve6(host));
      if (addresses.some((value) => value === ip)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function ingestRobotEvents(
  value: unknown,
  now = new Date(),
  dns?: RobotDns,
) {
  const input = robotIngestSchema.parse(value);
  const site = await prisma.site.findUnique({
    where: { id: input.siteId },
    select: { domain: true, archivedAt: true },
  });
  if (!site || site.archivedAt) throw new HttpError(404, "Site introuvable.");
  if (input.batchId) {
    const receipt = await prisma.seoCollectionRobotReceipt.findUnique({
      where: {
        siteId_batchId: { siteId: input.siteId, batchId: input.batchId },
      },
    });
    if (receipt)
      return {
        accepted: receipt.accepted,
        rejected: receipt.rejected,
        retentionDays: 30,
        duplicate: true,
      };
  }
  const verified: {
    key: {
      siteId: string;
      day: string;
      path: string;
      bot: string;
      status: number;
    };
    at: Date;
  }[] = [];
  for (const event of input.events) {
    const at = new Date(event.at);
    if (
      at.getTime() < now.getTime() - 30 * 86_400_000 ||
      at.getTime() > now.getTime() + 60_000
    )
      continue;
    if (!(await verifiedGooglebot(event.ip, event.userAgent, dns))) continue;
    const url = robotEventUrl(site.domain, event.url);
    if (!url) continue;
    // Deliberately retain no IP, query, credentials, user-agent or response body.
    const key = {
      siteId: input.siteId,
      day: event.at.slice(0, 10),
      path: url.pathname.slice(0, 1000),
      bot: "GOOGLEBOT_VERIFIED",
      status: event.status,
    };
    verified.push({ key, at });
  }
  const accepted = verified.length;
  const rejected = input.events.length - accepted;
  try {
    await prisma.$transaction(async (tx) => {
      if (input.batchId)
        await tx.seoCollectionRobotReceipt.create({
          data: {
            siteId: input.siteId,
            batchId: input.batchId,
            accepted,
            rejected,
            receivedAt: now,
          },
        });
      for (const { key, at } of verified)
        await tx.seoCollectionRobotDay.upsert({
          where: { siteId_day_path_bot_status: key },
          create: { ...key, lastAt: at },
          update: { count: { increment: 1 }, lastAt: at },
        });
      await tx.seoCollectionRobotDay.deleteMany({
        where: {
          day: {
            lt: new Date(now.getTime() - 30 * 86_400_000)
              .toISOString()
              .slice(0, 10),
          },
        },
      });
      await tx.seoCollectionRobotReceipt.deleteMany({
        where: {
          receivedAt: { lt: new Date(now.getTime() - 90 * 86_400_000) },
        },
      });
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002" || !input.batchId)
      throw error;
    const receipt = await prisma.seoCollectionRobotReceipt.findUnique({
      where: {
        siteId_batchId: { siteId: input.siteId, batchId: input.batchId },
      },
    });
    if (!receipt) throw error;
    return {
      accepted: receipt.accepted,
      rejected: receipt.rejected,
      retentionDays: 30,
      duplicate: true,
    };
  }
  return { accepted, rejected, retentionDays: 30, duplicate: false };
}
