import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { HttpError, notFound } from "@/lib/http";
import { sharedGa4Client } from "../ga4";
import {
  businessAvailability,
  businessEventSchema,
  businessSourceSchema,
  fetchBusinessReport,
  sumMeasuredValues,
  confirmDeclaredGa4Domain,
  normalizeCrmCountry,
} from "./business-core";
import { isIsoDate } from "../period";

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const sourceSelect = {
  id: true,
  siteId: true,
  kind: true,
  metric: true,
  eventName: true,
  definition: true,
  provenanceUrl: true,
  validatedAt: true,
  reviewAt: true,
  enabled: true,
  lastSyncedAt: true,
  lastError: true,
  coveredFrom: true,
  coveredTo: true,
} as const;

export async function saveBusinessSource(
  siteId: string,
  value: unknown,
  now = new Date(),
  validation?: Record<string, unknown>,
) {
  if (
    !(await prisma.site.findFirst({ where: { id: siteId, archivedAt: null } }))
  )
    throw notFound("Site");
  const data = businessSourceSchema.parse(value);
  if (
    data.reviewAt <= now ||
    data.reviewAt.getTime() > now.getTime() + 366 * DAY
  )
    throw new HttpError(
      400,
      "Date de révision future requise (un an maximum).",
    );
  if (
    data.kind === "CRM" &&
    (data.eventName !== "QUALIFIED" || data.metric !== "QUALIFIED_LEADS")
  )
    throw new HttpError(
      400,
      "Le connecteur CRM ne qualifie que les changements explicites vers QUALIFIED.",
    );
  if (
    data.eventName === "*" &&
    (data.metric !== "ORGANIC_CONVERSIONS" || data.kind !== "GA4")
  )
    throw new HttpError(
      400,
      "Le total d'événements clés GA4 ne qualifie pas un lead ou une vente.",
    );
  const token =
    data.kind === "WEBHOOK" ? randomBytes(32).toString("base64url") : null;
  const source = await prisma.$transaction(async (tx) => {
    const created = await tx.seoBusinessSource.create({
      data: {
        siteId,
        ...data,
        validatedAt: now,
        tokenHash: token ? hash(token) : null,
        ...(data.kind === "CRM"
          ? { config: JSON.stringify({ crmCoverageStart: now.toISOString() }) }
          : {}),
        ...(validation ? { config: JSON.stringify(validation) } : {}),
      },
      select: sourceSelect,
    });
    await ensureBusinessSchedule(siteId, tx);
    return created;
  });
  return { source, token }; // Returned once to the authenticated operator; never persisted in cleartext or logged.
}

export async function updateBusinessSourceState(
  siteId: string,
  value: unknown,
  now = new Date(),
) {
  const input = z
    .object({
      sourceId: z.string().min(1).max(100),
      enabled: z.boolean(),
      reviewAt: z.coerce.date().optional(),
    })
    .strict()
    .parse(value);
  const source = await prisma.seoBusinessSource.findFirst({
    where: { id: input.sourceId, siteId, site: { archivedAt: null } },
  });
  if (!source) throw notFound("Source métier");
  if (
    input.reviewAt &&
    (input.reviewAt <= now ||
      input.reviewAt.getTime() > now.getTime() + 366 * DAY)
  )
    throw new HttpError(400, "Date de révision future requise.");
  if (input.enabled && !input.reviewAt && source.reviewAt <= now)
    throw new HttpError(
      409,
      "Source expirée : revalidation explicite requise.",
    );
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(source.config);
  } catch {}
  const resumedCrm =
    source.kind === "CRM" &&
    input.enabled &&
    (!source.enabled || source.reviewAt <= now);
  if (source.kind === "CRM")
    config.crmCoverageStart = resumedCrm
      ? now.toISOString()
      : typeof config.crmCoverageStart === "string"
        ? config.crmCoverageStart
        : source.validatedAt.toISOString();
  return prisma.seoBusinessSource.update({
    where: { id: source.id },
    data: {
      enabled: input.enabled,
      ...(input.reviewAt ? { reviewAt: input.reviewAt, validatedAt: now } : {}),
      ...(source.kind === "CRM" ? { config: JSON.stringify(config) } : {}),
      ...(resumedCrm ? { coveredFrom: null, coveredTo: null } : {}),
    },
    select: sourceSelect,
  });
}

async function ensureBusinessSchedule(
  siteId: string,
  db: Pick<Prisma.TransactionClient, "seoCollectionSchedule"> = prisma,
) {
  return db.seoCollectionSchedule.upsert({
    where: { siteId_kind: { siteId, kind: "BUSINESS_EVENTS" } },
    create: {
      siteId,
      kind: "BUSINESS_EVENTS",
      enabled: true,
      intervalHours: 24,
      maxCostUsd: 0,
      payload: "{}",
    },
    update: {},
  });
}

/** Suggestions use real configured sources. No website form is labelled a qualified lead. */
export async function discoverBusinessSources(siteId: string) {
  const site = await prisma.site.findFirst({
    where: { id: siteId, archivedAt: null },
    select: { ga4PropertyId: true, domain: true },
  });
  if (!site) throw notFound("Site");
  const readiness = await prisma.seoSiteReadiness.findUnique({
    where: { siteId },
    select: { connections: true, checkedAt: true },
  });
  let observations: unknown[] = [];
  try {
    const value = JSON.parse(readiness?.connections ?? "{}");
    if (Array.isArray(value?.discovery?.observations))
      observations = value.discovery.observations;
  } catch {}
  const propertyObservation = observations.find(
    (o) =>
      o &&
      typeof o === "object" &&
      "kind" in o &&
      o.kind === "GA4" &&
      "state" in o &&
      o.state === "CONFIRMED" &&
      "value" in o &&
      o.value === site.ga4PropertyId,
  ) as Record<string, unknown> | undefined;
  const propertyDomainConfirmed = Boolean(
    readiness &&
      Date.now() - readiness.checkedAt.getTime() <= 6 * 3_600_000 &&
      observations.some(
        (o) =>
          o &&
          typeof o === "object" &&
          "kind" in o &&
          o.kind === "GA4" &&
          "state" in o &&
          o.state === "CONFIRMED" &&
          "value" in o &&
          o.value === site.ga4PropertyId &&
          "expiresAt" in o &&
          typeof o.expiresAt === "string" &&
          Date.parse(o.expiresAt) > Date.now(),
      ),
  );
  const products = await prisma.product.findMany({
    where: { siteId, archivedAt: null },
    select: { id: true, name: true },
  });
  const host = site.domain.toLowerCase().replace(/^www\./, "");
  const unlinked = await prisma.product.findMany({
    where: { siteId: null, archivedAt: null, url: { not: null } },
    select: { id: true, name: true, url: true },
    take: 100,
  });
  const candidates = unlinked
    .filter((product) => {
      try {
        const u = new URL(product.url!);
        return (
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          !u.port &&
          u.hostname.toLowerCase().replace(/^www\./, "") === host
        );
      } catch {
        return false;
      }
    })
    .map((product) => ({ ...product, proof: "EXACT_PRODUCT_URL_DOMAIN" }));
  return {
    ga4: site.ga4PropertyId
      ? {
          available: true,
          propertyId: site.ga4PropertyId,
          propertyDomainConfirmed,
          propertyDomainProof:
            propertyDomainConfirmed && propertyObservation
              ? {
                  source: String(
                    propertyObservation.source ?? "GA4_ADMIN_WEB_STREAM",
                  ),
                  observedAt: String(
                    propertyObservation.observedAt ??
                      readiness!.checkedAt.toISOString(),
                  ),
                  expiresAt: String(propertyObservation.expiresAt),
                }
              : null,
          metric: "ORGANIC_CONVERSIONS",
          definition:
            "Événements clés GA4 des sessions Organic Search ; aucune qualification de lead implicite.",
        }
      : { available: false },
    crm: {
      available: products.length > 0,
      products,
      candidates,
      definition:
        "ContactStatus.QUALIFIED : besoin et budget confirmés. Seules les transitions futures, liées à un produit de ce site au moment de la qualification, sont comptées. Le pays est celui explicitement déclaré dans le contact CRM, normalisé sans inférence géographique.",
      provenance: "prisma/schema.prisma:ContactStatus.QUALIFIED",
    },
  };
}

/** Bootstrap uses verified read access and existing product/site links, never a name match. */
export async function activateAvailableBusinessSources(
  siteId: string,
  now = new Date(),
) {
  const discovery = await discoverBusinessSources(siteId);
  const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId } });
  const host = site.domain.toLowerCase().replace(/^www\./, "");
  const matchingSites = await prisma.site.count({
    where: { archivedAt: null, domain: { in: [host, `www.${host}`] } },
  });
  if (matchingSites === 1)
    for (const candidate of discovery.crm.candidates)
      await prisma.product.updateMany({
        where: {
          id: candidate.id,
          siteId: null,
          url: candidate.url,
          archivedAt: null,
        },
        data: { siteId },
      });
  const linkedProducts = await prisma.product.count({
    where: { siteId, archivedAt: null },
  });
  const created = [];
  const reviewAt = new Date(now.getTime() + 30 * DAY);
  let domainProof: Record<string, unknown> | null =
    discovery.ga4.available && discovery.ga4.propertyDomainConfirmed
      ? {
          ...discovery.ga4.propertyDomainProof,
          propertyId: site.ga4PropertyId,
          domain: site.domain,
        }
      : null;
  let client: ReturnType<typeof sharedGa4Client> = null;
  try {
    if (site.ga4PropertyId) client = sharedGa4Client();
  } catch {
    /* Invalid analytics credentials do not prevent an independently configured CRM source. */
  }
  if (!domainProof && site.ga4PropertyId && client) {
    try {
      const proof = await confirmDeclaredGa4Domain(
        client,
        site.ga4PropertyId,
        site.domain,
        iso(new Date(now.getTime() - 59 * DAY)),
        iso(new Date(now.getTime() - 3 * DAY)),
      );
      if (proof) domainProof = { ...proof, observedAt: now.toISOString() };
    } catch {
      /* An unavailable read does not confirm a declared association. */
    }
  }
  if (discovery.ga4.available && domainProof && site.ga4PropertyId) {
    const existing = await prisma.seoBusinessSource.findUnique({
      where: { siteId_kind_eventName: { siteId, kind: "GA4", eventName: "*" } },
    });
    if (!existing) {
      if (!client) throw new Error("Compte de lecture GA4 absent.");
      await fetchBusinessReport(
        client,
        site.ga4PropertyId,
        "*",
        iso(new Date(now.getTime() - 10 * DAY)),
        iso(new Date(now.getTime() - 3 * DAY)),
        site.domain,
      );
      created.push(
        (
          await saveBusinessSource(
            siteId,
            {
              kind: "GA4",
              metric: "ORGANIC_CONVERSIONS",
              eventName: "*",
              definition:
                "Total GA4 keyEvents observés sur les sessions Organic Search du domaine confirmé. La langue est celle du navigateur. Aucune qualification de lead ni vente implicite.",
              provenanceUrl:
                "https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema",
              reviewAt,
            },
            now,
            { domainProof },
          )
        ).source,
      );
    }
  }
  if (linkedProducts > 0) {
    const existing = await prisma.seoBusinessSource.findUnique({
      where: {
        siteId_kind_eventName: { siteId, kind: "CRM", eventName: "QUALIFIED" },
      },
    });
    if (!existing) {
      const source = (
        await saveBusinessSource(
          siteId,
          {
            kind: "CRM",
            metric: "QUALIFIED_LEADS",
            eventName: "QUALIFIED",
            definition: discovery.crm.definition,
            provenanceUrl:
              "https://github.com/bkourouma/mission-control/blob/e73c48314fe92b8187bbc4cd21283cee8a802b6d/prisma/schema.prisma#L2156",
            reviewAt,
          },
          now,
        )
      ).source;
      created.push(source);
      await prisma.seoBusinessGoal.create({
        data: {
          siteId,
          sourceId: source.id,
          name: "Qualifications CRM (transitions explicites)",
          metric: "QUALIFIED_LEADS",
          enabled: true,
        },
      });
    }
  }
  return {
    created,
    discovery: await discoverBusinessSources(siteId),
    domainProof,
    limitations:
      site.ga4PropertyId && !domainProof
        ? ["GA4_PROPERTY_DOMAIN_NOT_CONFIRMED"]
        : [],
  };
}

export async function listBusinessSources(siteId: string, now = new Date()) {
  const sources = await prisma.seoBusinessSource.findMany({
    where: { siteId },
    select: sourceSelect,
    orderBy: { createdAt: "asc" },
  });
  return Promise.all(
    sources.map(async (source) => {
      const totals = await prisma.seoBusinessObservation.aggregate({
        where: { sourceId: source.id, isTest: false },
        _sum: { count: true, value: true },
      });
      const amounts = await prisma.seoBusinessObservation.groupBy({
        by: ["currency"],
        where: { sourceId: source.id, isTest: false, value: { not: null } },
        _sum: { value: true },
        orderBy: { currency: "asc" },
        take: 32,
      });
      const money = sumMeasuredValues(
        amounts.map((r) => ({ value: r._sum.value, currency: r.currency })),
      );
      return {
        ...source,
        state: !source.enabled
          ? "DISABLED"
          : source.reviewAt < now
            ? "REVIEW_EXPIRED"
            : businessAvailability({
                configured: true,
                covered:
                  source.coveredFrom !== null &&
                  source.coveredTo !== null &&
                  source.coveredFrom <= source.coveredTo,
                rows: [{ count: totals._sum.count ?? 0 }],
              }),
        totalCount: totals._sum.count,
        totalValue: money.value,
        currency: money.currency,
        monetaryLimitations: money.limitations,
      };
    }),
  );
}

type Tx = Prisma.TransactionClient;
export async function recordBusinessEvent(
  tx: Tx,
  source: { id: string; siteId: string },
  raw: unknown,
  now = new Date(),
) {
  const e = businessEventSchema.parse(raw);
  if (
    e.at.getTime() > now.getTime() + 60_000 ||
    e.at.getTime() < now.getTime() - 90 * DAY
  )
    throw new HttpError(400, "Date métier hors fenêtre de 90 jours.");
  const eventHash = hash(source.id + "\0" + e.eventId);
  if (
    await tx.seoBusinessReceipt.findUnique({
      where: { sourceId_eventHash: { sourceId: source.id, eventHash } },
    })
  )
    return { duplicate: true };
  const daily = await tx.seoBusinessReceipt.count({
    where: {
      sourceId: source.id,
      receivedAt: { gte: new Date(iso(now) + "T00:00:00Z") },
    },
  });
  if (daily >= 10_000)
    throw new HttpError(
      429,
      "Quota quotidien métier atteint pour cette source.",
    );
  // Unique receipt and aggregate are committed together; duplicate retries never count twice.
  const nonce = randomUUID();
  const receipt = await tx.seoBusinessReceipt.upsert({
    where: { sourceId_eventHash: { sourceId: source.id, eventHash } },
    update: {},
    create: { id: nonce, sourceId: source.id, eventHash, receivedAt: now },
  });
  if (receipt.id !== nonce) return { duplicate: true };
  const key = {
    sourceId: source.id,
    date: iso(e.at),
    pagePath: e.pagePath,
    country: e.country.toLowerCase(),
    language: e.language.toLowerCase(),
    device: e.device,
    isTest: e.isTest,
  };
  const where = { sourceId_date_pagePath_country_language_device_isTest: key };
  const previous = await tx.seoBusinessObservation.findUnique({ where });
  if (previous?.currency && e.currency && previous.currency !== e.currency)
    throw new HttpError(
      409,
      "Devises différentes : agrégation monétaire refusée.",
    );
  await tx.seoBusinessObservation.upsert({
    where,
    create: {
      ...key,
      siteId: source.siteId,
      count: 1,
      value: e.value,
      currency: e.currency,
      observedAt: now,
    },
    update: {
      count: { increment: 1 },
      ...(e.value !== null
        ? {
            value: previous?.value === null ? e.value : { increment: e.value },
            currency: e.currency,
          }
        : {}),
      observedAt: now,
    },
  });
  return { duplicate: false };
}

export async function ingestBusinessEvent(
  sourceId: string,
  token: string,
  raw: unknown,
  now = new Date(),
) {
  const source = await prisma.seoBusinessSource.findUnique({
    where: { id: sourceId },
    include: { site: { select: { archivedAt: true } } },
  });
  const tokenDigest = hash(token);
  if (
    !source?.tokenHash ||
    tokenDigest.length !== source.tokenHash.length ||
    !timingSafeEqual(Buffer.from(tokenDigest), Buffer.from(source.tokenHash))
  )
    throw new HttpError(401, "Jeton métier invalide.");
  if (
    source.kind !== "WEBHOOK" ||
    !source.enabled ||
    source.reviewAt <= now ||
    source.site.archivedAt
  )
    throw new HttpError(409, "Source métier désactivée ou à réviser.");
  const batch = z
    .object({
      events: z.array(businessEventSchema).max(100),
      coverage: z
        .object({
          from: z.string().refine(isIsoDate),
          to: z.string().refine(isIsoDate),
        })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  if (
    batch.events.some((e) => e.isTest) &&
    process.env.NODE_ENV === "production"
  )
    throw new HttpError(400, "Aucun événement de test accepté en production.");
  const coverage = batch.coverage;
  if (
    coverage &&
    (coverage.from > coverage.to ||
      Date.parse(coverage.to) - Date.parse(coverage.from) > 31 * DAY ||
      coverage.to >= iso(now) ||
      coverage.from < iso(new Date(now.getTime() - 90 * DAY)) ||
      batch.events.some((e) => e.isTest))
  )
    throw new HttpError(
      400,
      "Couverture réelle complète de 31 jours maximum, terminée avant aujourd'hui, requise.",
    );
  return prisma.$transaction(async (tx) => {
    const current = await tx.seoBusinessSource.findUniqueOrThrow({
      where: { id: source.id },
      include: { site: { select: { archivedAt: true } } },
    });
    if (
      !current.enabled ||
      current.reviewAt <= now ||
      current.tokenHash !== source.tokenHash ||
      current.site.archivedAt
    )
      throw new HttpError(409, "Autorisation métier modifiée.");
    const results = [];
    for (const event of batch.events)
      results.push(await recordBusinessEvent(tx, source, event, now));
    if (coverage) {
      const joins =
        current.coveredFrom &&
        current.coveredTo &&
        Date.parse(coverage.from) <= Date.parse(current.coveredTo) + DAY &&
        Date.parse(current.coveredFrom) <= Date.parse(coverage.to) + DAY;
      await tx.seoBusinessSource.update({
        where: { id: source.id },
        data: {
          coveredFrom: joins
            ? [current.coveredFrom!, coverage.from].sort()[0]
            : coverage.from,
          coveredTo: joins
            ? [current.coveredTo!, coverage.to].sort().at(-1)
            : coverage.to,
          lastSyncedAt: now,
          lastError: null,
        },
      });
    }
    return {
      accepted: results.filter((r) => !r.duplicate).length,
      duplicates: results.filter((r) => r.duplicate).length,
      coverage: coverage ?? null,
    };
  });
}

/** Only future, explicit CRM qualification transitions. No PII leaves the CRM tables. */
export async function recordCrmQualification(
  tx: Tx,
  contactId: string,
  activityId: string,
  now = new Date(),
) {
  const contact = await tx.contact.findUnique({
    where: { id: contactId },
    select: { country: true },
  });
  const country = normalizeCrmCountry(contact?.country);
  const links = await tx.contactProduct.findMany({
    where: { contactId, product: { siteId: { not: null }, archivedAt: null } },
    select: { product: { select: { siteId: true } } },
  });
  for (const siteId of new Set(
    links.map((l) => l.product.siteId).filter((x): x is string => Boolean(x)),
  )) {
    const sources = await tx.seoBusinessSource.findMany({
      where: {
        siteId,
        kind: "CRM",
        metric: "QUALIFIED_LEADS",
        eventName: "QUALIFIED",
        enabled: true,
        reviewAt: { gt: now },
        site: { archivedAt: null },
      },
    });
    for (const source of sources)
      await recordBusinessEvent(
        tx,
        source,
        { eventId: activityId, at: now, country },
        now,
      );
  }
}

export async function syncBusinessSources(
  siteId: string,
  now = new Date(),
  signal?: AbortSignal,
) {
  const site = await prisma.site.findFirstOrThrow({
    where: { id: siteId, archivedAt: null },
  });
  const sources = await prisma.seoBusinessSource.findMany({
    where: { siteId, enabled: true, reviewAt: { gt: now } },
    take: 10,
  });
  const outcomes = [];
  for (const source of sources) {
    signal?.throwIfAborted();
    if (source.kind === "WEBHOOK") continue;
    try {
      if (source.kind === "GA4") {
        const client = sharedGa4Client();
        if (!client || !site.ga4PropertyId)
          throw new Error("Propriété GA4 ou compte de lecture absent.");
        const from = iso(new Date(now.getTime() - 59 * DAY)),
          to = iso(new Date(now.getTime() - 3 * DAY));
        const rows = await fetchBusinessReport(
          client,
          site.ga4PropertyId,
          source.eventName,
          from,
          to,
          site.domain,
        );
        signal?.throwIfAborted();
        await prisma.$transaction(async (tx) => {
          const current = await tx.seoBusinessSource.findFirst({
            where: {
              id: source.id,
              enabled: true,
              reviewAt: { gt: new Date() },
              site: {
                archivedAt: null,
                domain: site.domain,
                ga4PropertyId: site.ga4PropertyId,
              },
            },
          });
          if (!current)
            throw new Error(
              "Source ou propriété métier révoquée pendant la lecture.",
            );
          await tx.seoBusinessObservation.deleteMany({
            where: {
              sourceId: source.id,
              date: { gte: from, lte: to },
              isTest: false,
            },
          });
          for (const row of rows)
            await tx.seoBusinessObservation.create({
              data: { sourceId: source.id, siteId, ...row, observedAt: now },
            });
          await tx.seoBusinessSource.update({
            where: { id: source.id },
            data: {
              lastSyncedAt: now,
              lastError: null,
              coveredFrom: from,
              coveredTo: to,
            },
          });
        });
        outcomes.push({
          sourceId: source.id,
          state: rows.length ? "OBSERVED" : "ZERO_OBSERVED",
          rows: rows.length,
        });
      } else if (source.kind === "CRM") {
        // The first partial day is excluded: the hook did not observe its earlier hours.
        let config: Record<string, unknown> = {};
        try {
          config = JSON.parse(source.config);
        } catch {}
        const start =
          typeof config.crmCoverageStart === "string" &&
          Number.isFinite(Date.parse(config.crmCoverageStart))
            ? new Date(config.crmCoverageStart)
            : source.validatedAt;
        const from = iso(new Date(start.getTime() + DAY)),
          to = iso(new Date(now.getTime() - DAY));
        await prisma.seoBusinessSource.update({
          where: { id: source.id },
          data: {
            lastSyncedAt: now,
            lastError: null,
            coveredFrom: from,
            coveredTo: to,
          },
        });
        outcomes.push({
          sourceId: source.id,
          state: from <= to ? "COVERED" : "MISSING",
        });
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      await prisma.seoBusinessSource.update({
        where: { id: source.id },
        data: {
          lastError:
            "Lecture métier échouée ; aucune donnée absente convertie en zéro.",
        },
      });
      outcomes.push({ sourceId: source.id, state: "FAILED" });
    }
  }
  await prisma.seoBusinessReceipt.deleteMany({
    where: { receivedAt: { lt: new Date(now.getTime() - 90 * DAY) } },
  });
  await prisma.seoBusinessObservation.deleteMany({
    where: { siteId, date: { lt: iso(new Date(now.getTime() - 400 * DAY)) } },
  });
  return {
    sources: outcomes,
    measured: outcomes.filter(
      (x) => x.state !== "FAILED" && x.state !== "MISSING",
    ).length,
  };
}

export async function businessGoalSeries(
  siteId: string,
  goal: {
    sourceId?: string | null;
    metric: string;
    country: string | null;
    language: string | null;
    device: string | null;
  },
  from: string,
  to: string,
  pagePath: string | null,
  now = new Date(),
) {
  const alpha3: Record<string, string> = {
    civ: "ci",
    fra: "fr",
    sen: "sn",
    mli: "ml",
    bfa: "bf",
    tgo: "tg",
    ben: "bj",
    gin: "gn",
    cmr: "cm",
    gab: "ga",
    cod: "cd",
    cog: "cg",
    gha: "gh",
    nga: "ng",
    ken: "ke",
    zaf: "za",
    mdg: "mg",
    mar: "ma",
    dza: "dz",
    tun: "tn",
    usa: "us",
    gbr: "gb",
    can: "ca",
    bel: "be",
    che: "ch",
    deu: "de",
    esp: "es",
    ita: "it",
  };
  const country = goal.country
    ? goal.country.length === 2
      ? goal.country.toLowerCase()
      : alpha3[goal.country.toLowerCase()]
    : null;
  if (goal.country && !country)
    return {
      state: "MISSING",
      points: [],
      value: null,
      limitations: ["BUSINESS_COUNTRY_ALPHA2_REQUIRED"],
    };
  const sources = await prisma.seoBusinessSource.findMany({
    where: {
      siteId,
      enabled: true,
      metric: goal.metric,
      ...(goal.sourceId
        ? { id: goal.sourceId }
        : goal.metric === "ORGANIC_CONVERSIONS"
          ? { kind: "GA4", eventName: "*" }
          : { id: "__explicit_source_required__" }),
    },
    take: 2,
  });
  if (sources.length !== 1)
    return {
      state: "NOT_CONFIGURED",
      points: [],
      value: null,
      limitations: [
        sources.length > 1
          ? "BUSINESS_SOURCE_AMBIGUOUS"
          : "BUSINESS_SOURCE_NOT_CONFIGURED",
      ],
    };
  const source = sources[0];
  const attributionMissing =
    source.kind === "CRM" &&
    Boolean(
      pagePath || goal.language || (goal.device && goal.device !== "ALL"),
    );
  if (attributionMissing)
    return {
      state: "MISSING",
      points: [],
      value: null,
      limitations: ["CRM_ATTRIBUTION_DIMENSIONS_NOT_CAPTURED"],
    };
  const coverageComplete = Boolean(
    source.coveredFrom &&
      source.coveredTo &&
      source.coveredFrom <= from &&
      source.coveredTo >= to &&
      source.reviewAt > now &&
      source.lastSyncedAt &&
      source.lastSyncedAt <= now &&
      now.getTime() - source.lastSyncedAt.getTime() <= 7 * DAY,
  );
  const rows = await prisma.seoBusinessObservation.findMany({
    where: {
      sourceId: source.id,
      date: { gte: from, lte: to },
      isTest: false,
      ...(pagePath ? { pagePath } : {}),
      ...(country ? { country } : {}),
      ...(goal.language
        ? goal.language.includes("-")
          ? { language: goal.language.toLowerCase() }
          : {
              OR: [
                { language: goal.language.toLowerCase() },
                { language: { startsWith: goal.language.toLowerCase() + "-" } },
              ],
            }
        : {}),
      ...(goal.device && goal.device !== "ALL" ? { device: goal.device } : {}),
    },
    orderBy: { date: "asc" },
  });
  const unknownFilters: Prisma.SeoBusinessObservationWhereInput[] = [
    ...(country ? [{ country: "" }] : []),
    ...(goal.language ? [{ language: "" }] : []),
    ...(goal.device && goal.device !== "ALL" ? [{ device: "" }] : []),
    ...(pagePath ? [{ pagePath: "" }] : []),
  ];
  const unattributed = unknownFilters.length
    ? await prisma.seoBusinessObservation.count({
        where: {
          sourceId: source.id,
          date: { gte: from, lte: to },
          isTest: false,
          count: { gt: 0 },
          OR: unknownFilters,
        },
      })
    : 0;
  const covered = coverageComplete && unattributed === 0;
  const money = sumMeasuredValues(rows);
  const byDay = new Map<string, number>();
  for (const row of rows)
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.count);
  const points = [];
  if (covered)
    for (
      let at = Date.parse(from + "T00:00:00Z");
      at <= Date.parse(to + "T00:00:00Z");
      at += DAY
    ) {
      const date = iso(new Date(at));
      points.push({ date, sessions: 0, conversions: byDay.get(date) ?? 0 });
    }
  else
    for (const [date, count] of byDay)
      points.push({ date, sessions: 0, conversions: count });
  return {
    state: businessAvailability({ configured: true, covered, rows }),
    points,
    value: money.value,
    currency: money.currency,
    limitations: [
      ...(!covered ? ["BUSINESS_COVERAGE_INCOMPLETE"] : []),
      ...(!source.lastSyncedAt ||
      now.getTime() - source.lastSyncedAt.getTime() > 7 * DAY
        ? ["BUSINESS_SOURCE_STALE"]
        : []),
      ...(unattributed ? ["BUSINESS_SEGMENT_ATTRIBUTION_INCOMPLETE"] : []),
      ...money.limitations,
      ...(source.kind === "CRM" &&
      Boolean(
        pagePath || goal.language || (goal.device && goal.device !== "ALL"),
      )
        ? ["CRM_ATTRIBUTION_DIMENSIONS_NOT_CAPTURED"]
        : []),
      ...(source.kind === "GA4"
        ? [
            "GA4_LANGUAGE_IS_BROWSER_LANGUAGE",
            "GA4_ORGANIC_CHANNEL_ATTRIBUTION",
          ]
        : []),
      ...(source.kind === "CRM" ? ["CRM_COUNTRY_IS_CONTACT_DECLARATION"] : []),
    ],
  };
}
