import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
let dir: string;
let db: typeof import("@/lib/db");
let business: typeof import("./business");
const now = new Date();
const day = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
beforeAll(async () => {
  const parent = resolve(".next/implementation");
  mkdirSync(parent, { recursive: true });
  dir = mkdtempSync(join(parent, "business-"));
  const file = join(dir, "data.db");
  writeFileSync(file, "");
  const url = "file:" + file.split(String.fromCharCode(92)).join("/");
  process.env.DATABASE_URL = url;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  for (const key of Object.keys(env))
    if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(
    process.execPath,
    [
      join(process.cwd(), "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { env, stdio: "inherit" },
  );
  db = await import("@/lib/db");
  business = await import("./business");
}, 120_000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
async function site(name: string) {
  return db.prisma.site.create({
    data: { name, domain: `${name}.example`, scopeValue: `${name}.example` },
  });
}
async function source(siteId: string, kind: "WEBHOOK" | "CRM" = "WEBHOOK") {
  return business.saveBusinessSource(
    siteId,
    {
      kind,
      metric: kind === "CRM" ? "QUALIFIED_LEADS" : "FORM_SUBMISSIONS",
      eventName: kind === "CRM" ? "QUALIFIED" : "contact_accepted",
      definition:
        "Submission accepted by the server, not a qualified lead or a sale.",
      provenanceUrl: "https://example.com/source-code",
      reviewAt: new Date(now.getTime() + 30 * day),
    },
    now,
  );
}
describe("business ingestion and measurement integration", () => {
  it("reconciles a missing CRM product link only from its exact domain, never its name", async () => {
    const s = await site("reconcile");
    const proven = await db.prisma.product.create({
      data: {
        name: "Different name",
        kind: "PRODUCT",
        url: `https://${s.domain}/product`,
      },
    });
    const ambiguous = await db.prisma.product.create({
      data: {
        name: "reconcile",
        kind: "PRODUCT",
        url: "https://unrelated.example",
      },
    });
    const discovery = await business.discoverBusinessSources(s.id);
    expect(discovery.crm.candidates.map((p) => p.id)).toEqual([proven.id]);
    const activated = await business.activateAvailableBusinessSources(
      s.id,
      now,
    );
    expect(activated.created.map((s) => s.kind)).toEqual(["CRM"]);
    expect(activated.discovery.crm.available).toBe(true);
    expect(
      (await db.prisma.product.findUniqueOrThrow({ where: { id: proven.id } }))
        .siteId,
    ).toBe(s.id);
    expect(
      (
        await db.prisma.product.findUniqueOrThrow({
          where: { id: ambiguous.id },
        })
      ).siteId,
    ).toBeNull();
    expect(
      await db.prisma.seoBusinessObservation.count({ where: { siteId: s.id } }),
    ).toBe(0);
    const crm = await db.prisma.seoBusinessSource.findFirstOrThrow({
      where: { siteId: s.id, kind: "CRM" },
    });
    expect(JSON.parse(crm.config)).toHaveProperty("crmCoverageStart");
    expect(JSON.parse(crm.config)).not.toHaveProperty("domainProof");
  });
  it("persists the actual domain proof on the activated GA4 source", async () => {
    const s = await site("ga4-proof");
    await db.prisma.site.update({
      where: { id: s.id },
      data: { ga4PropertyId: "123" },
    });
    const ga4 = await import("../ga4");
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            dimensionValues: [{ value: s.domain }],
            metricValues: [{ value: "12" }],
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const spy = vi
      .spyOn(ga4, "sharedGa4Client")
      .mockReturnValue({ serviceAccount: "isolated", request });
    try {
      const result = await business.activateAvailableBusinessSources(s.id, now);
      const row = await db.prisma.seoBusinessSource.findFirstOrThrow({
        where: { siteId: s.id, kind: "GA4" },
      });
      expect(result.domainProof).toMatchObject({
        source: "GA4_DATA_API_POSITIVE_HOSTNAME",
        domain: s.domain,
        propertyId: "123",
        eventCount: 12,
        observedAt: now.toISOString(),
      });
      expect(JSON.parse(row.config).domainProof).toEqual(result.domainProof);
      expect(JSON.parse(row.config)).not.toHaveProperty("crmCoverageStart");
      expect(
        await db.prisma.seoBusinessObservation.count({
          where: { siteId: s.id },
        }),
      ).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
  it("feeds real indexation, competitor and business observations into recommendation priorities", async () => {
    const s = await site("diagnostic"),
      created = await source(s.id);
    const url = `https://${s.domain}/contact`;
    const recRow = await db.prisma.seoRecommendation.create({
      data: {
        siteId: s.id,
        fingerprint: "diag",
        title: "Inspect contact traffic",
        source: "AUDIT",
        pageUrl: url,
      },
    });
    for (let i = 3; i < 60; i++)
      await db.prisma.gscPageDay.create({
        data: {
          siteId: s.id,
          date: iso(new Date(now.getTime() - i * day)),
          page: url,
          clicks: i < 31 ? 50 : 100,
          impressions: i < 31 ? 500 : 1000,
          positionSum: i < 31 ? 4500 : 5000,
        },
      });
    await db.prisma.seoCollectionJob.create({
      data: {
        siteId: s.id,
        kind: "URL_INSPECTION",
        status: "DONE",
        stage: "MEASURED",
        finishedAt: new Date(now.getTime() - day),
        result: JSON.stringify({
          version: "GOOGLE_INDEXED_SNAPSHOT",
          url,
          verdict: "FAIL",
        }),
      },
    });
    const keyword = await db.prisma.seoKeyword.create({
      data: {
        siteId: s.id,
        seoSiteId: s.id,
        siteDomain: s.domain,
        query: "contact",
        page: "/contact",
        status: "TRACKED",
      },
    });
    for (const [i, position, rank] of [
      [8, 5, 10],
      [1, 9, 4],
    ])
      await db.prisma.seoRankCheck.create({
        data: {
          siteId: s.id,
          keywordId: keyword.id,
          device: "mobile",
          locationCode: 1,
          languageCode: "fr",
          weekStart: iso(new Date(now.getTime() - i * day)),
          checkedAt: new Date(now.getTime() - i * day),
          position,
          url,
          results: JSON.stringify([[rank, "competitor.example"]]),
        },
      });
    await db.prisma.seoBusinessSource.update({
      where: { id: created.source.id },
      data: {
        coveredFrom: iso(new Date(now.getTime() - 60 * day)),
        coveredTo: iso(new Date(now.getTime() - 3 * day)),
        lastSyncedAt: now,
      },
    });
    await db.prisma.seoBusinessObservation.create({
      data: {
        siteId: s.id,
        sourceId: created.source.id,
        date: iso(new Date(now.getTime() - 4 * day)),
        pagePath: "/contact",
        country: "ci",
        language: "fr",
        device: "MOBILE",
        count: 3,
        value: 99,
        currency: "XOF",
        observedAt: now,
      },
    });
    await db.prisma.seoBusinessGoal.create({
      data: {
        siteId: s.id,
        sourceId: created.source.id,
        name: "Accepted forms in CI",
        metric: "FORM_SUBMISSIONS",
        country: "ci",
      },
    });
    const { getRecommendation } = await import("../superviseur/store");
    const rec = await getRecommendation(recRow.id);
    if (!rec) throw new Error("Missing fixture");
    const { buildRecommendationPriorities } = await import("./diagnostic");
    const result = (await buildRecommendationPriorities([rec], now)).get(
      rec.id,
    )!;
    expect(result.diagnosis.hypotheses).toEqual(["INDEXATION", "COMPETITION"]);
    expect(result.diagnosis.evidence.map((e) => e.source)).toEqual(
      expect.arrayContaining(["URL_INSPECTION", "SERP_COMPARISON", "GSC"]),
    );
    expect(result.business[0]).toMatchObject({
      metric: "FORM_SUBMISSIONS",
      country: "ci",
      state: "OBSERVED",
      observedCount: 3,
      measuredValue: 99,
    });
    expect(result.score).toBeGreaterThan(0);
  });
  it("scopes authentication and atomically deduplicates even at the exact same millisecond", async () => {
    const s = await site("dedup"),
      one = await source(s.id),
      other = await source((await site("other")).id);
    const event = {
      eventId: "opaque-1",
      at: new Date(now.getTime() - day),
      country: "CI",
      language: "fr",
      device: "MOBILE",
      pagePath: "/contact",
    };
    await expect(
      business.ingestBusinessEvent(
        one.source.id,
        other.token!,
        { events: [event] },
        now,
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      await business.ingestBusinessEvent(
        one.source.id,
        one.token!,
        { events: [event, event] },
        now,
      ),
    ).toMatchObject({ accepted: 1, duplicates: 1 });
    expect(
      await business.ingestBusinessEvent(
        one.source.id,
        one.token!,
        { events: [event] },
        now,
      ),
    ).toMatchObject({ accepted: 0, duplicates: 1 });
    const rows = await db.prisma.seoBusinessObservation.findMany({
      where: { sourceId: one.source.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      count: 1,
      country: "ci",
      language: "fr",
      device: "MOBILE",
    });
    expect(JSON.stringify(rows)).not.toContain("opaque-1");
    expect((await business.listBusinessSources(s.id))[0]).not.toHaveProperty(
      "tokenHash",
    );
  });
  it("separates test observations, requires complete coverage for zero, and measures actual segments", async () => {
    const s = await site("segments"),
      created = await source(s.id);
    const from = iso(new Date(now.getTime() - 7 * day)),
      to = iso(new Date(now.getTime() - day));
    const raw = {
      eventId: "real",
      at: new Date(now.getTime() - 2 * day),
      country: "CI",
      language: "fr-ci",
      device: "MOBILE",
      pagePath: "/contact",
      value: 100,
      currency: "XOF",
    };
    await business.ingestBusinessEvent(
      created.source.id,
      created.token!,
      { events: [raw], coverage: { from, to } },
      now,
    );
    await db.prisma.$transaction((tx) =>
      business.recordBusinessEvent(
        tx,
        created.source,
        { ...raw, eventId: "test", isTest: true },
        now,
      ),
    );
    const goal = {
      sourceId: created.source.id,
      metric: "FORM_SUBMISSIONS",
      country: "civ",
      language: "fr-ci",
      device: "MOBILE",
    };
    const measured = await business.businessGoalSeries(
      s.id,
      goal,
      from,
      to,
      "/contact",
    );
    expect(measured.state).toBe("OBSERVED");
    expect(measured.points).toHaveLength(7);
    expect(measured.points.reduce((n, r) => n + r.conversions, 0)).toBe(1);
    expect(measured.value).toBe(100);
    const zero = await business.businessGoalSeries(
      s.id,
      { ...goal, country: "fr" },
      from,
      to,
      "/contact",
    );
    expect(zero.state).toBe("ZERO_OBSERVED");
    const missing = await business.businessGoalSeries(
      s.id,
      goal,
      iso(new Date(now.getTime() - 20 * day)),
      to,
      "/contact",
    );
    expect(missing.state).toBe("PARTIAL");
    const absent = await business.businessGoalSeries(
      s.id,
      { ...goal, sourceId: null, metric: "QUALIFIED_LEADS" },
      from,
      to,
      null,
    );
    expect(absent.state).toBe("NOT_CONFIGURED");
    await business.ingestBusinessEvent(
      created.source.id,
      created.token!,
      {
        events: [
          {
            eventId: "unknown-country",
            at: new Date(now.getTime() - 2 * day),
            pagePath: "/contact",
            language: "fr",
            device: "MOBILE",
          },
        ],
      },
      now,
    );
    const unknownCountry = await business.businessGoalSeries(
      s.id,
      { ...goal, country: "fr" },
      from,
      to,
      "/contact",
    );
    expect(unknownCountry.state).toBe("MISSING");
    expect(unknownCountry.limitations).toContain(
      "BUSINESS_SEGMENT_ATTRIBUTION_INCOMPLETE",
    );
  });
  it("refuses PII, currency mixing, source revocation and production test conversions", async () => {
    const s = await site("protected"),
      created = await source(s.id);
    const at = new Date(now.getTime() - day);
    await expect(
      business.ingestBusinessEvent(
        created.source.id,
        created.token!,
        { events: [{ eventId: "pii", at, email: "private@example.com" }] },
        now,
      ),
    ).rejects.toThrow();
    await business.ingestBusinessEvent(
      created.source.id,
      created.token!,
      { events: [{ eventId: "v1", at, value: 2, currency: "EUR" }] },
      now,
    );
    await expect(
      business.ingestBusinessEvent(
        created.source.id,
        created.token!,
        { events: [{ eventId: "v2", at, value: 2, currency: "USD" }] },
        now,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.prisma.seoBusinessReceipt.count({
        where: { sourceId: created.source.id },
      }),
    ).toBe(1);
    await business.ingestBusinessEvent(
      created.source.id,
      created.token!,
      {
        events: [
          {
            eventId: "v3",
            at: new Date(now.getTime() - 2 * day),
            value: 2,
            currency: "USD",
          },
        ],
      },
      now,
    );
    const listed = (await business.listBusinessSources(s.id))[0];
    expect(listed.totalValue).toBeNull();
    expect(listed.monetaryLimitations).toContain("BUSINESS_CURRENCY_MIXED");
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(
        business.ingestBusinessEvent(
          created.source.id,
          created.token!,
          { events: [{ eventId: "test", at, isTest: true }] },
          now,
        ),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      vi.unstubAllEnvs();
    }
    await db.prisma.seoBusinessSource.update({
      where: { id: created.source.id },
      data: { enabled: false },
    });
    await expect(
      business.ingestBusinessEvent(
        created.source.id,
        created.token!,
        { events: [{ eventId: "disabled", at }] },
        now,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("instruments only a real future CRM qualification for the product's proven site", async () => {
    const s = await site("crm"),
      created = await source(s.id, "CRM");
    const product = await db.prisma.product.create({
      data: { name: "Product", kind: "PRODUCT", siteId: s.id },
    });
    const contact = await db.prisma.contact.create({
      data: {
        firstName: "Isolated fixture",
        status: "NEW",
        interests: { create: { productId: product.id } },
      },
    });
    const { updateContact } = await import("@/lib/crm/contacts");
    await updateContact(contact.id, { status: "CONTACTED" });
    expect(
      await db.prisma.seoBusinessObservation.count({
        where: { sourceId: created.source.id },
      }),
    ).toBe(0);
    await updateContact(contact.id, { status: "QUALIFIED" });
    await updateContact(contact.id, { status: "QUALIFIED" });
    const rows = await db.prisma.seoBusinessObservation.findMany({
      where: { sourceId: created.source.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(1);
    expect(JSON.stringify(rows)).not.toContain(contact.id);
    const unavailable = await business.businessGoalSeries(
      s.id,
      {
        sourceId: created.source.id,
        metric: "QUALIFIED_LEADS",
        country: "ci",
        language: null,
        device: null,
      },
      iso(now),
      iso(now),
      null,
    );
    expect(unavailable.state).toBe("MISSING");
  });
  it("counts a simultaneous CRM qualification request as one real transition", async () => {
    const s = await site("crm-concurrent"),
      created = await source(s.id, "CRM");
    const product = await db.prisma.product.create({
      data: { name: "Concurrent product", kind: "PRODUCT", siteId: s.id },
    });
    const contact = await db.prisma.contact.create({
      data: {
        firstName: "Isolated concurrent fixture",
        status: "NEW",
        interests: { create: { productId: product.id } },
      },
    });
    const { updateContact } = await import("@/lib/crm/contacts");
    await Promise.all([
      updateContact(contact.id, { status: "QUALIFIED" }),
      updateContact(contact.id, { status: "QUALIFIED" }),
    ]);
    expect(
      await db.prisma.contactActivity.count({
        where: { contactId: contact.id, kind: "STATUS_CHANGE" },
      }),
    ).toBe(1);
    const rows = await db.prisma.seoBusinessObservation.findMany({
      where: { sourceId: created.source.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(1);
  });
  it("measures a CRM country declared on the actual qualification and leaves missing attribution incomplete", async () => {
    const s = await site("crm-country"),
      created = await source(s.id, "CRM");
    const start = new Date(now.getTime() - 2 * day),
      measuredAt = new Date(now.getTime() + day);
    await db.prisma.seoBusinessSource.update({
      where: { id: created.source.id },
      data: {
        config: JSON.stringify({ crmCoverageStart: start.toISOString() }),
      },
    });
    const product = await db.prisma.product.create({
      data: { name: "Country fixture", kind: "PRODUCT", siteId: s.id },
    });
    const contact = await db.prisma.contact.create({
      data: {
        firstName: "Isolated country fixture",
        country: "FR",
        status: "NEW",
        interests: { create: { productId: product.id } },
      },
    });
    const { updateContact } = await import("@/lib/crm/contacts");
    await updateContact(contact.id, { country: "CI", status: "QUALIFIED" });
    const rows = await db.prisma.seoBusinessObservation.findMany({
      where: { sourceId: created.source.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ country: "ci", count: 1 });
    await business.syncBusinessSources(s.id, measuredAt);
    const goal = {
      sourceId: created.source.id,
      metric: "QUALIFIED_LEADS",
      country: "ci",
      language: null,
      device: null,
    };
    const measured = await business.businessGoalSeries(
      s.id,
      goal,
      iso(now),
      iso(now),
      null,
      measuredAt,
    );
    expect(measured.state).toBe("OBSERVED");
    expect(measured.points[0].conversions).toBe(1);
    expect(measured.limitations).toContain(
      "CRM_COUNTRY_IS_CONTACT_DECLARATION",
    );
    const { createContact } = await import("@/lib/crm/contacts");
    await createContact({
      firstName: "Isolated qualified creation",
      status: "QUALIFIED",
      country: "CIV",
      productIds: [product.id],
    });
    expect(
      (
        await db.prisma.seoBusinessObservation.findMany({
          where: { sourceId: created.source.id, country: "ci" },
        })
      )[0].count,
    ).toBe(2);
    const other = await db.prisma.contact.create({
      data: {
        firstName: "Isolated unknown fixture",
        country: "Congo",
        status: "NEW",
        interests: { create: { productId: product.id } },
      },
    });
    await updateContact(other.id, { status: "QUALIFIED" });
    expect(
      (
        await db.prisma.seoBusinessObservation.findMany({
          where: { sourceId: created.source.id, country: "" },
        })
      )[0].count,
    ).toBe(1);
    const partial = await business.businessGoalSeries(
      s.id,
      goal,
      iso(now),
      iso(now),
      null,
      measuredAt,
    );
    expect(partial.state).toBe("PARTIAL");
    expect(partial.limitations).toContain(
      "BUSINESS_SEGMENT_ATTRIBUTION_INCOMPLETE",
    );
    const missing = await business.businessGoalSeries(
      s.id,
      { ...goal, language: "fr" },
      iso(now),
      iso(now),
      null,
      measuredAt,
    );
    expect(missing.state).toBe("MISSING");
  });
  it("does not turn a CRM pause or expired review into covered zero days", async () => {
    const s = await site("crm-gap"),
      created = await source(s.id, "CRM");
    const old = new Date(now.getTime() - 10 * day);
    await db.prisma.seoBusinessSource.update({
      where: { id: created.source.id },
      data: {
        validatedAt: old,
        config: JSON.stringify({ crmCoverageStart: old.toISOString() }),
      },
    });
    await business.syncBusinessSources(s.id, now);
    await business.updateBusinessSourceState(
      s.id,
      { sourceId: created.source.id, enabled: false },
      new Date(now.getTime() - 2 * day),
    );
    await business.updateBusinessSourceState(
      s.id,
      { sourceId: created.source.id, enabled: true },
      now,
    );
    await business.syncBusinessSources(s.id, now);
    const result = await business.businessGoalSeries(
      s.id,
      {
        sourceId: created.source.id,
        metric: "QUALIFIED_LEADS",
        country: null,
        language: null,
        device: null,
      },
      iso(new Date(now.getTime() - 5 * day)),
      iso(new Date(now.getTime() - day)),
      null,
    );
    expect(result.state).toBe("MISSING");
    expect(result.points).toEqual([]);
  });
  it("refuses an otherwise valid source token for an archived site", async () => {
    const s = await site("archived-source"),
      created = await source(s.id);
    await db.prisma.site.update({
      where: { id: s.id },
      data: { archivedAt: now },
    });
    await expect(
      business.ingestBusinessEvent(
        created.source.id,
        created.token!,
        { events: [{ eventId: "archived", at: now }] },
        now,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("rechecks a GA4 source revoked while the read was in flight", async () => {
    const s = await site("ga4-revoked");
    await db.prisma.site.update({
      where: { id: s.id },
      data: { ga4PropertyId: "123" },
    });
    const created = await business.saveBusinessSource(
      s.id,
      {
        kind: "GA4",
        metric: "ORGANIC_CONVERSIONS",
        eventName: "*",
        definition:
          "Actual GA4 key events for organic sessions of the declared source.",
        provenanceUrl: "https://example.com/definition",
        reviewAt: new Date(now.getTime() + 30 * day),
      },
      now,
    );
    const ga4 = await import("../ga4");
    const spy = vi.spyOn(ga4, "sharedGa4Client").mockReturnValue({
      serviceAccount: "isolated",
      request: async <T>() => {
        await db.prisma.seoBusinessSource.update({
          where: { id: created.source.id },
          data: { enabled: false },
        });
        return { rowCount: 0, rows: [] } as T;
      },
    });
    try {
      const result = await business.syncBusinessSources(s.id, now);
      expect(result.sources[0].state).toBe("FAILED");
      expect(
        (
          await db.prisma.seoBusinessSource.findUniqueOrThrow({
            where: { id: created.source.id },
          })
        ).coveredTo,
      ).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
