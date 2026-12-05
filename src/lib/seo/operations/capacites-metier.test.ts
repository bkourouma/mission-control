import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const db = vi.hoisted(() => ({
  site: { findUnique: vi.fn(), findMany: vi.fn() },
  projectRepo: { findFirst: vi.fn() },
  seoSyncRun: { findMany: vi.fn() },
  autopilotRecState: { findUnique: vi.fn() },
  claudeRun: { findUnique: vi.fn() },
  seoSiteReadiness: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn() },
  seoCapability: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn() },
  seoBusinessFact: { findMany: vi.fn(), create: vi.fn() },
  seoWordPressConnection: { findUnique: vi.fn() },
  seoWritingDocument: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  seoOriginalityRun: { findFirst: vi.fn() },
  seoPublication: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn(),
  },
}));
const autonomousPolicy = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../autopilote/politique", () => ({
  loadEffectivePolicy: autonomousPolicy.load,
}));
const wp = vi.hoisted(() => ({
  assertCanPublish: vi.fn(),
  getPublicationPost: vi.fn(),
  setPublicationStatus: vi.fn(),
  getPostStatus: vi.fn(),
  verifyPublishedPage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("./qualification-discovery", () => ({
  discoverSiteConfiguration: vi.fn(async () => ({
    version: 1,
    checkedAt: "2026-11-20T08:00:00Z",
    expiresAt: "2026-11-20T14:00:00Z",
    page: { url: "https://site.test/", status: 200, publishedSha: "a".repeat(40) },
    selected: { repository: "owner/repo", gscProperty: null, ga4PropertyId: null, umamiWebsiteId: null },
    technology: "NEXTJS", languages: ["fr"], observations: [{ kind: "GSC", value: "sc-domain:site.test", state: "CONFIRMED" }], limitations: [],
  })),
}));
vi.mock("../wordpress/service", () => ({
  testConnection: vi.fn(),
  loadWordPressPublicationClient: vi.fn(async () => ({
    client: wp,
    siteUrl: "https://site.test",
  })),
}));

import { assertSiteCapability } from "./capacites";
import {
  getVerifierBusinessSources,
  saveBusinessFact,
  verificationKnowledgeProblem,
} from "./connaissances";
import {
  refreshSiteReadiness,
  refreshSiteReadinessTick,
  isExecutedTestStep,
} from "./qualification";
import * as collectionQueue from "./queue";
import { planEditorialAction } from "./editorial";
import {
  publicationHash,
  publishValidatedWordPress,
  rollbackWordPressPublication,
  tickWordPressPublications,
} from "./publication";
import { contentHashOfHtml } from "../originality/fingerprint";
import { parseVerifierReport } from "../autopilote/verificateur";

const now = new Date("2026-11-20T08:00:00Z");
const sha = "a".repeat(40);
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  autonomousPolicy.load.mockResolvedValue({
    active: true,
    inactiveReason: null,
    paused: false,
  });
  db.site.findUnique.mockResolvedValue({
    id: "site",
    domain: "site.test",
    language: "fr",
    archivedAt: null,
    gscProperty: "sc-domain:site.test",
  });
  db.seoSyncRun.findMany.mockResolvedValue([]);
  db.seoCapability.findUnique.mockResolvedValue({ enabled: true });
  db.seoSiteReadiness.findUnique.mockResolvedValue({
    checkedAt: now,
    headSha: sha,
    chainSha: sha,
    chainVerifiedAt: now,
    blockers: "[]",
    connections: '{"wordpress":true}',
  });
  db.seoBusinessFact.findMany.mockResolvedValue([
    {
      id: "fact",
      kind: "FEATURE",
      statement: "Facturation",
      source: "base/offre.md",
      reviewAt: new Date("2027-01-01"),
      validatedAt: now,
    },
  ]);
});

describe("capacités liées au site et à la chaîne", () => {
  it.each([
    "Run npm test",
    "Run npm run test:unit",
    "pnpm test:e2e",
    "Run node --test tests/unit/*.test.ts",
    "Run npx vitest run",
    "npx playwright test",
    "Unit tests",
    "Integration tests",
    "Tests unitaires",
    "Exécuter les tests unitaires",
    "Tests de bout en bout",
  ])("reconnaît une étape de tests explicite : %s", (name) => {
    expect(isExecutedTestStep(name)).toBe(true);
  });
  it.each([
    "Contrôle de santé",
    "Test de santé",
    "Health check",
    "Run npm run typecheck",
    "Run npm run lint",
    "Run npm run build",
    "Install test dependencies",
    "Setup latest Node",
    "Install Vitest",
    "Cache Playwright browsers",
    "Run npm run test:install",
  ])(
    "refuse un contrôle ou une préparation comme preuve de tests : %s",
    (name) => {
      expect(isExecutedTestStep(name)).toBe(false);
    },
  );
  it("planifie au plus une qualification gratuite dans la file persistante", async () => {
    db.site.findMany.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);
    db.seoSiteReadiness.findMany.mockResolvedValue([
      { siteId: "s1", checkedAt: now },
    ]);
    const enqueue = vi
      .spyOn(collectionQueue, "enqueueCollection")
      .mockResolvedValue({ id: "queued" } as Awaited<
        ReturnType<typeof collectionQueue.enqueueCollection>
      >);
    await expect(refreshSiteReadinessTick(now)).resolves.toMatchObject({
      scheduled: 1,
      siteId: "s2",
    });
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enqueue.mock.calls[0][0]).toMatchObject({
      siteId: "s2",
      kind: "SITE_QUALIFICATION",
    });
    enqueue.mockRestore();
  });
  it("refuse une capacité désactivée, une qualification périmée et une preuve sur un autre SHA", async () => {
    db.seoCapability.findUnique.mockResolvedValueOnce(null);
    await expect(assertSiteCapability("site", "CODE", now)).rejects.toThrow(
      "non autorisée",
    );
    db.seoSiteReadiness.findUnique.mockResolvedValueOnce({
      checkedAt: new Date("2026-10-01"),
    });
    await expect(assertSiteCapability("site", "CODE", now)).rejects.toThrow(
      "périmée",
    );
    db.seoSiteReadiness.findUnique.mockResolvedValueOnce({
      checkedAt: now,
      headSha: sha,
      chainSha: "b".repeat(40),
      blockers: "[]",
    });
    await expect(assertSiteCapability("site", "CODE", now)).rejects.toThrow(
      "SHA courant",
    );
  });
  it("n'accepte pas un nom CI/CD sans étapes de tests et de déploiement réussies", async () => {
    db.projectRepo.findFirst.mockResolvedValue({ fullName: "owner/repo" });
    db.seoWordPressConnection.findUnique.mockResolvedValue(null);
    db.seoSiteReadiness.upsert.mockImplementation(({ create }) => create);
    const responses = [
      { default_branch: "master" },
      { sha },
      {
        content: Buffer.from(
          JSON.stringify({
            scripts: { build: "next build", test: "vitest" },
            dependencies: { next: "16" },
          }),
        ).toString("base64"),
      },
      { workflows: [{ name: "CI/CD", path: ".github/workflows/deploy.yml" }] },
      {
        workflow_runs: [
          {
            id: 1,
            head_sha: sha,
            conclusion: "success",
            name: "CI/CD",
            updated_at: now.toISOString(),
          },
        ],
      },
      { jobs: [{ name: "deploy", conclusion: "skipped", steps: [] }] },
    ];
    const fetch = vi.fn(async () => Response.json(responses.shift()));
    const row = await refreshSiteReadiness("site", {
      fetch,
      token: "secret",
      now,
    });
    expect(row.chainSha).toBeNull();
    expect(JSON.parse(row.blockers)).toContain(
      "Chaîne CI/déploiement réussie non observée sur le SHA courant",
    );
    expect(fetch.mock.calls.length).toBe(6);
  });
  it("qualifie des workflows CI et déploiement séparés au même SHA et un script test:unit", async () => {
    db.projectRepo.findFirst.mockResolvedValue({ fullName: "owner/repo" });
    db.seoWordPressConnection.findUnique.mockResolvedValue(null);
    db.seoSiteReadiness.upsert.mockImplementation(({ create }) => create);
    const responses = [
      { default_branch: "master" },
      { sha },
      {
        content: Buffer.from(
          JSON.stringify({
            scripts: { build: "next build", "test:unit": "vitest" },
            dependencies: { next: "16" },
          }),
        ).toString("base64"),
      },
      {
        workflows: [
          { name: "CI", path: ".github/workflows/ci.yml" },
          { name: "Deploy production", path: ".github/workflows/deploy.yml" },
        ],
      },
      {
        workflow_runs: [
          {
            id: 1,
            workflow_id: 10,
            head_sha: sha,
            conclusion: "success",
            name: "CI",
            updated_at: now.toISOString(),
          },
          {
            id: 2,
            workflow_id: 20,
            head_sha: sha,
            conclusion: "success",
            name: "Deploy production",
            updated_at: now.toISOString(),
          },
        ],
      },
      {
        jobs: [
          {
            name: "checks",
            conclusion: "success",
            steps: [{ name: "Run npm run test:unit", conclusion: "success" }],
          },
        ],
      },
      { jobs: [{ name: "deploy", conclusion: "success", steps: [] }] },
    ];
    const fetch = vi.fn(async (url: unknown) => {
      // GitHub répond réellement 404 pour /repos/owner/repo/.
      if (String(url) === "https://api.github.com/repos/owner/repo/")
        return new Response(null, { status: 404 });
      return Response.json(responses.shift());
    });
    const row = await refreshSiteReadiness("site", {
      fetch,
      token: "secret",
      now,
    });
    expect(row.chainSha).toBe(sha);
    expect(JSON.parse(row.blockers)).toEqual([]);
    expect(fetch.mock.calls[0][0]).toBe(
      "https://api.github.com/repos/owner/repo",
    );
  });
  it("ne prend pas une sonde de santé du déploiement pour l'exécution des tests du projet", async () => {
    db.projectRepo.findFirst.mockResolvedValue({ fullName: "owner/repo" });
    db.seoWordPressConnection.findUnique.mockResolvedValue(null);
    db.seoSiteReadiness.upsert.mockImplementation(({ create }) => create);
    const responses = [
      { default_branch: "master" },
      { sha },
      {
        content: Buffer.from(
          JSON.stringify({
            scripts: {
              build: "next build",
              test: "node --test tests/unit/*.test.ts",
            },
            dependencies: { next: "16" },
          }),
        ).toString("base64"),
      },
      { workflows: [{ name: "CI/CD", path: ".github/workflows/deploy.yml" }] },
      {
        workflow_runs: [
          {
            id: 1,
            workflow_id: 10,
            head_sha: sha,
            conclusion: "success",
            name: "CI/CD",
            updated_at: now.toISOString(),
          },
        ],
      },
      {
        jobs: [
          {
            name: "checks",
            conclusion: "success",
            steps: [
              { name: "Run npm run typecheck", conclusion: "success" },
              { name: "Run npm run lint", conclusion: "success" },
              { name: "Run npm run build", conclusion: "success" },
            ],
          },
          {
            name: "deploy",
            conclusion: "success",
            steps: [{ name: "Contrôle de santé", conclusion: "success" }],
          },
        ],
      },
    ];
    const fetch = vi.fn(async () => Response.json(responses.shift()));
    const row = await refreshSiteReadiness("site", {
      fetch,
      token: "secret",
      now,
    });
    expect(row.chainSha).toBeNull();
    expect(JSON.parse(row.blockers)).toContain(
      "Chaîne CI/déploiement réussie non observée sur le SHA courant",
    );
  });
  it("ne réutilise pas l'ancien succès d'un workflow dont la dernière exécution a échoué", async () => {
    db.projectRepo.findFirst.mockResolvedValue({ fullName: "owner/repo" });
    db.seoWordPressConnection.findUnique.mockResolvedValue(null);
    db.seoSiteReadiness.upsert.mockImplementation(({ create }) => create);
    const responses = [
      { default_branch: "master" },
      { sha },
      {
        content: Buffer.from(
          JSON.stringify({ scripts: { build: "next build", test: "vitest" } }),
        ).toString("base64"),
      },
      { workflows: [{ name: "CI" }, { name: "Deploy" }] },
      {
        workflow_runs: [
          {
            id: 3,
            workflow_id: 10,
            head_sha: sha,
            conclusion: "failure",
            name: "CI",
            updated_at: now.toISOString(),
          },
          {
            id: 2,
            workflow_id: 20,
            head_sha: sha,
            conclusion: "success",
            name: "Deploy",
            updated_at: now.toISOString(),
          },
          {
            id: 1,
            workflow_id: 10,
            head_sha: sha,
            conclusion: "success",
            name: "CI",
            updated_at: now.toISOString(),
          },
        ],
      },
    ];
    const fetch = vi.fn(async () => Response.json(responses.shift()));
    const row = await refreshSiteReadiness("site", {
      fetch,
      token: "secret",
      now,
    });
    expect(row.chainSha).toBeNull();
    expect(fetch.mock.calls.length).toBe(5);
  });
  it.each(["failure","cancelled","timed_out",null])("bloque un workflow Compliance %s malgré CI et déploiement réussis",async(conclusion)=>{
    db.projectRepo.findFirst.mockResolvedValue({fullName:"owner/repo"});db.seoWordPressConnection.findUnique.mockResolvedValue(null);db.seoSiteReadiness.upsert.mockImplementation(({create})=>create);
    const responses=[{default_branch:"master"},{sha},{content:Buffer.from(JSON.stringify({scripts:{build:"next build",test:"vitest"}})).toString("base64")},{workflows:[{name:"CI"},{name:"Deploy"},{name:"Compliance"}]},{total_count:3,workflow_runs:[{id:1,workflow_id:1,head_sha:sha,conclusion:"success",name:"CI",updated_at:now.toISOString()},{id:2,workflow_id:2,head_sha:sha,conclusion:"success",name:"Deploy",updated_at:now.toISOString()},{id:3,workflow_id:3,head_sha:sha,conclusion,name:"Compliance",updated_at:now.toISOString()}]}];
    const fetch=vi.fn(async()=>Response.json(responses.shift()));const row=await refreshSiteReadiness("site",{fetch,token:"secret",now});
    expect(row.chainSha).toBeNull();expect(fetch).toHaveBeenCalledTimes(5);
  });
  it("refuse un inventaire de workflows incomplet annoncé par total_count",async()=>{
    db.projectRepo.findFirst.mockResolvedValue({fullName:"owner/repo"});db.seoWordPressConnection.findUnique.mockResolvedValue(null);db.seoSiteReadiness.upsert.mockImplementation(({create})=>create);
    const responses=[{default_branch:"master"},{sha},{content:Buffer.from(JSON.stringify({scripts:{build:"next build",test:"vitest"}})).toString("base64")},{workflows:[{name:"CI/CD"}]},{total_count:2,workflow_runs:[{id:1,workflow_id:1,head_sha:sha,conclusion:"success",name:"CI/CD",updated_at:now.toISOString()}]}];
    const fetch=vi.fn(async()=>Response.json(responses.shift()));const row=await refreshSiteReadiness("site",{fetch,token:"secret",now});
    expect(row.chainSha).toBeNull();expect(fetch).toHaveBeenCalledTimes(5);
  });
});

describe("faits métier et sources du vérificateur", () => {
  it("refuse la fusion si une preuve citée est révoquée après le verdict OK", async () => {
    const [fact] = await getVerifierBusinessSources("site", now);
    db.autopilotRecState.findUnique.mockResolvedValue({
      verifyRunId: "verification",
    });
    db.claudeRun.findUnique.mockResolvedValue({
      body: JSON.stringify({ knowledgeSources: [fact.reference] }),
      report: JSON.stringify({
        verdict: "OK",
        summary: "Conforme",
        reasons: [],
        claims: [{ text: "Facturation", source: fact.reference }],
      }),
    });
    await expect(
      verificationKnowledgeProblem("rec", "site", now),
    ).resolves.toBeNull();
    db.seoBusinessFact.findMany.mockResolvedValue([]);
    await expect(
      verificationKnowledgeProblem("rec", "site", now),
    ).resolves.toContain("révoquée");
  });
  it("référence un contenu précis et rejette une référence inventée", async () => {
    const sources = await getVerifierBusinessSources("site", now);
    expect(sources[0].reference).toMatch(/^knowledge\/fact\/[a-f0-9]{64}$/);
    const report = JSON.stringify({
      verdict: "OK",
      summary: "Conforme",
      reasons: [],
      claims: [{ text: "Facturation", source: sources[0].reference }],
    });
    expect(parseVerifierReport(report)?.verdict).toBe("REFUS");
    expect(parseVerifierReport(report, [sources[0].reference])?.verdict).toBe(
      "OK",
    );
    expect(
      parseVerifierReport(report, ["knowledge/fact/invented"])?.verdict,
    ).toBe("REFUS");
  });
  it("refuse les chemins traversants et les faits dont la révision est échue", async () => {
    await expect(
      saveBusinessFact(
        "site",
        {
          kind: "PRICE",
          statement: "100 euros",
          source: "base/../secrets",
          validated: true,
          reviewAt: "2027-01-01",
        },
        now,
      ),
    ).rejects.toThrow();
    await expect(
      saveBusinessFact(
        "site",
        {
          kind: "PRICE",
          statement: "100 euros",
          source: "base/prix.md",
          validated: true,
          reviewAt: "2026-01-01",
        },
        now,
      ),
    ).rejects.toThrow("futur");
  });
});

describe("arbitrage éditorial", () => {
  const opportunity = {
    existingUrls: ["https://site.test/page"],
    hasValidatedBusinessKnowledge: true,
    evidenceFresh: true,
    competingOwnPages: false,
    internalLinksMissing: false,
    coverageGap: false,
    monthlyDemand: 300,
  };
  it("privilégie enrichissement, liens ou fusion et attend si preuves absentes", () => {
    expect(planEditorialAction(opportunity).action).toBe("ENRICH");
    expect(
      planEditorialAction({ ...opportunity, internalLinksMissing: true })
        .action,
    ).toBe("INTERNAL_LINKS");
    expect(
      planEditorialAction({
        ...opportunity,
        existingUrls: ["a", "b"],
        competingOwnPages: true,
      }).action,
    ).toBe("MERGE");
    expect(
      planEditorialAction({ ...opportunity, evidenceFresh: false }).action,
    ).toBe("WAIT");
  });
  it("autorise la création d'un article de blog sans demande mesurée, mais jamais sans lacune, faits ou preuves", () => {
    const creation = {
      ...opportunity,
      existingUrls: [],
      coverageGap: true,
      monthlyDemand: null,
      demandOptional: true,
    };
    expect(planEditorialAction(creation).action).toBe("CREATE");
    expect(planEditorialAction({ ...creation, demandOptional: false }).action).toBe("WAIT");
    expect(planEditorialAction({ ...creation, coverageGap: false }).action).toBe("WAIT");
    expect(planEditorialAction({ ...creation, hasValidatedBusinessKnowledge: false }).action).toBe("WAIT");
    expect(planEditorialAction({ ...creation, evidenceFresh: false }).action).toBe("WAIT");
    expect(planEditorialAction({ ...creation, existingUrls: ["a"] }).action).toBe("ENRICH");
  });
});

describe("publication durable et rollback", () => {
  const post = {
    id: 7,
    status: "draft",
    link: "https://site.test/article",
    title: "Facturation",
    content: "<p>Facturation disponible.</p>",
    excerpt: "",
  };
  function prepare() {
    db.seoWritingDocument.findFirst.mockResolvedValue({
      id: "doc",
      title: post.title,
      status: "VALIDATED",
      wpPostId: 7,
      wpPostUrl: "https://site.test/wp-admin/post.php?post=7",
      content: post.content,
    });
    db.seoOriginalityRun.findFirst.mockResolvedValue({
      level: "good",
      contentHash: contentHashOfHtml(post.content),
      createdAt: now,
    });
    db.seoPublication.findUnique.mockResolvedValue({
      id: "pub",
      siteId: "site",
      postId: 7,
      documentId: "doc",
      contentHash: publicationHash(post),
      status: "PREPARED",
      updatedAt: now,
    });
    wp.getPublicationPost
      .mockResolvedValueOnce(post)
      .mockResolvedValueOnce({ ...post, status: "publish" });
    db.seoPublication.updateMany.mockResolvedValue({ count: 1 });
    db.seoPublication.update.mockImplementation(({ data }) => data);
  }
  it.each([
    {
      reason: "environnement",
      environment: "0",
      policy: { active: true, inactiveReason: null, paused: false },
    },
    {
      reason: "coupe-circuit global",
      environment: "1",
      policy: { active: false, inactiveReason: "KILL_SWITCH", paused: false },
    },
    {
      reason: "site désactivé",
      environment: "1",
      policy: { active: false, inactiveReason: "SITE_DISABLED", paused: false },
    },
    {
      reason: "site suspendu",
      environment: "1",
      policy: { active: true, inactiveReason: null, paused: true },
    },
  ])(
    "le worker ne publie rien avec $reason",
    async ({ environment, policy }) => {
      prepare();
      vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", environment);
      vi.stubEnv("MC_SEO_SUPERVISOR_ENABLED", "1");
      autonomousPolicy.load.mockResolvedValue(policy);
      db.seoCapability.findMany.mockResolvedValue([{ siteId: "site" }]);
      db.seoPublication.findMany.mockResolvedValue([]);
      db.seoWritingDocument.findMany.mockResolvedValue([{ id: "doc" }]);
      await expect(tickWordPressPublications(now)).resolves.toEqual([]);
      expect(wp.setPublicationStatus).not.toHaveBeenCalled();
    },
  );
  it("recontrôle la pause juste avant le POST lorsque la politique change pendant la préparation", async () => {
    prepare();
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "1");
    vi.stubEnv("MC_SEO_SUPERVISOR_ENABLED", "1");
    autonomousPolicy.load
      .mockResolvedValueOnce({
        active: true,
        inactiveReason: null,
        paused: false,
      })
      .mockResolvedValue({ active: true, inactiveReason: null, paused: true });
    await expect(
      publishValidatedWordPress("site", "doc", now, { autonomous: true }),
    ).rejects.toThrow("suspendue");
    expect(autonomousPolicy.load).toHaveBeenCalledTimes(2);
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
    expect(db.seoPublication.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "RETRY" }),
      }),
    );
  });
  it("recontrôle l'environnement juste avant le POST", async () => {
    prepare();
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "1");
    vi.stubEnv("MC_SEO_SUPERVISOR_ENABLED", "1");
    wp.getPublicationPost.mockReset().mockImplementation(async () => {
      vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "0");
      return post;
    });
    await expect(
      publishValidatedWordPress("site", "doc", now, { autonomous: true }),
    ).rejects.toThrow("environnement");
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("autorise un WordPress vérifié sans dépôt GitHub si les vrais interrupteurs sont actifs", async () => {
    prepare();
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "1");
    vi.stubEnv("MC_SEO_SUPERVISOR_ENABLED", "1");
    autonomousPolicy.load.mockResolvedValue({
      active: false,
      inactiveReason: "REPO_NOT_LINKED",
      paused: false,
    });
    await expect(
      publishValidatedWordPress("site", "doc", now, { autonomous: true }),
    ).resolves.toMatchObject({ status: "VERIFIED" });
    expect(wp.setPublicationStatus).toHaveBeenCalledWith(7, "publish");
  });
  it("garde la publication manuelle explicite distincte du coupe-circuit des décisions autonomes", async () => {
    prepare();
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "0");
    autonomousPolicy.load.mockResolvedValue({
      active: false,
      inactiveReason: "KILL_SWITCH",
      paused: true,
    });
    await expect(
      publishValidatedWordPress("site", "doc", now),
    ).resolves.toMatchObject({ status: "VERIFIED" });
    expect(autonomousPolicy.load).not.toHaveBeenCalled();
  });
  it("poursuit la vérification publique d'un POST déjà envoyé même pendant une pause", async () => {
    prepare();
    vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "0");
    db.seoPublication.findUnique.mockResolvedValue({
      id: "pub",
      siteId: "site",
      postId: 7,
      documentId: "doc",
      contentHash: publicationHash(post),
      status: "RETRY",
      updatedAt: now,
    });
    wp.getPublicationPost
      .mockReset()
      .mockResolvedValue({ ...post, status: "publish" });
    await expect(
      publishValidatedWordPress("site", "doc", now, { autonomous: true }),
    ).resolves.toMatchObject({ status: "VERIFIED" });
    expect(wp.verifyPublishedPage).toHaveBeenCalledWith(post.link);
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it.each(["révocation", "nouvelle interdiction"])(
    "recontrôle les faits métier avant le POST après %s",
    async (reason) => {
      prepare();
      const valid = {
        id: "fact",
        kind: "FEATURE",
        statement: "Facturation",
        source: "base/offre.md",
        reviewAt: new Date("2027-01-01"),
        validatedAt: now,
      };
      db.seoBusinessFact.findMany
        .mockResolvedValueOnce([valid])
        .mockResolvedValue(
          reason === "révocation"
            ? []
            : [
                valid,
                {
                  ...valid,
                  id: "forbidden",
                  kind: "FORBIDDEN",
                  statement: "Facturation disponible",
                },
              ],
        );
      await expect(
        publishValidatedWordPress("site", "doc", now),
      ).rejects.toThrow(reason === "révocation" ? "révoqué" : "interdite");
      expect(wp.setPublicationStatus).not.toHaveBeenCalled();
    },
  );
  it("refuse une capacité de publication révoquée pendant les lectures WordPress", async () => {
    prepare();
    db.seoCapability.findUnique
      .mockResolvedValueOnce({ enabled: true })
      .mockResolvedValue({ enabled: false });
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "non autorisée",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("refuse un contrôle d'originalité défavorable obtenu pendant la préparation", async () => {
    prepare();
    db.seoOriginalityRun.findFirst
      .mockResolvedValueOnce({
        level: "good",
        contentHash: contentHashOfHtml(post.content),
        createdAt: now,
      })
      .mockResolvedValue({
        level: "low",
        contentHash: contentHashOfHtml(post.content),
        createdAt: now,
      });
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "originalité a changé",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("publie l'article exact puis relit et confirme le statut distant", async () => {
    prepare();
    await expect(
      publishValidatedWordPress("site", "doc", now),
    ).resolves.toMatchObject({ status: "VERIFIED" });
    expect(wp.setPublicationStatus).toHaveBeenCalledWith(7, "publish");
    expect(db.seoPublication.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "PREPARED", updatedAt: now }),
      }),
    );
  });
  it("ne publie rien si un autre processus a pris le bail", async () => {
    prepare();
    db.seoPublication.updateMany.mockResolvedValue({ count: 0 });
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "déjà prise",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("refuse un balisage distant modifié même lorsque le texte reste identique", async () => {
    prepare();
    db.seoPublication.findUnique.mockResolvedValue(null);
    wp.getPublicationPost.mockReset().mockResolvedValue({
      ...post,
      content: '<p><a href="https://evil.test">Facturation disponible.</a></p>',
    });
    expect(
      contentHashOfHtml(
        '<p><a href="https://evil.test">Facturation disponible.</a></p>',
      ),
    ).toBe(contentHashOfHtml(post.content));
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "balisage",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it.each([
    { label: "sans espace après", suffix: "" },
    { label: "avec espaces et sauts de ligne après", suffix: "\n\n  " },
  ])(
    "refuse explicitement un brouillon qui finit par un bloc JSON-LD ($label)",
    async ({ suffix }) => {
      prepare();
      const structuredData =
        '{"@context":"https://schema.org","@type":"Article"}';
      db.seoWritingDocument.findFirst.mockResolvedValue({
        id: "doc",
        title: post.title,
        status: "VALIDATED",
        wpPostId: 7,
        wpPostUrl: "https://site.test/wp-admin/post.php?post=7",
        content: post.content,
        structuredData,
      });
      db.seoPublication.findUnique.mockResolvedValue(null);
      wp.getPublicationPost.mockReset().mockResolvedValue({
        ...post,
        content: `${post.content}
<script type="application/ld+json">${structuredData}</script>${suffix}`,
      });
      await expect(
        publishValidatedWordPress("site", "doc", now),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("données structurées"),
      });
      expect(wp.setPublicationStatus).not.toHaveBeenCalled();
    },
  );
  it("garde le message habituel quand le titre diffère, même avec un bloc JSON-LD final", async () => {
    prepare();
    const structuredData =
      '{"@context":"https://schema.org","@type":"Article"}';
    db.seoWritingDocument.findFirst.mockResolvedValue({
      id: "doc",
      title: post.title,
      status: "VALIDATED",
      wpPostId: 7,
      wpPostUrl: "https://site.test/wp-admin/post.php?post=7",
      content: post.content,
      structuredData,
    });
    db.seoPublication.findUnique.mockResolvedValue(null);
    wp.getPublicationPost.mockReset().mockResolvedValue({
      ...post,
      // Même texte (le contrôle du titre en texte brut passe), balisage différent : c'est la comparaison stricte qui refuse.
      title: `<span>${post.title}</span>`,
      content: `${post.content}
<script type="application/ld+json">${structuredData}</script>`,
    });
    const error = await publishValidatedWordPress("site", "doc", now).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({
      status: 409,
      message: "Le balisage ou le titre WordPress a changé depuis le document validé",
    });
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("refuse un extrait distant contenant une affirmation absente du texte validé", async () => {
    prepare();
    db.seoPublication.findUnique.mockResolvedValue(null);
    wp.getPublicationPost
      .mockReset()
      .mockResolvedValue({ ...post, excerpt: "Résultats garantis" });
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "extrait",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("remet au brouillon un contenu inchangé dont la vérification publique échoue", async () => {
    prepare();
    wp.getPublicationPost
      .mockReset()
      .mockResolvedValueOnce(post)
      .mockResolvedValue({ ...post, status: "publish" });
    wp.getPostStatus.mockResolvedValue({ status: "draft" });
    wp.verifyPublishedPage.mockRejectedValue(new Error("noindex"));
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "Publication non confirmée",
    );
    expect(wp.setPublicationStatus).toHaveBeenLastCalledWith(7, "draft");
    expect(db.seoPublication.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "ROLLED_BACK" }),
      }),
    );
  });
  it("ne remplace jamais silencieusement un texte édité pendant la publication", async () => {
    prepare();
    wp.getPublicationPost
      .mockReset()
      .mockResolvedValue({ ...post, content: "<p>Autre contenu</p>" });
    await expect(publishValidatedWordPress("site", "doc", now)).rejects.toThrow(
      "changé",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
  it("le hash porte aussi sur le titre et l'extrait", () => {
    expect(publicationHash(post)).not.toBe(
      publicationHash({ ...post, title: "Nouveau titre" }),
    );
    expect(publicationHash(post)).toBe(
      createHash("sha256")
        .update(JSON.stringify([post.title, post.content, post.excerpt]))
        .digest("hex"),
    );
  });
  it("refuse le rollback si le contenu a changé", async () => {
    db.seoPublication.findFirst.mockResolvedValue({
      id: "pub",
      status: "VERIFIED",
      postId: 7,
      contentHash: publicationHash(post),
    });
    wp.getPublicationPost.mockResolvedValue({
      ...post,
      title: "Modifié manuellement",
    });
    await expect(rollbackWordPressPublication("site", "pub")).rejects.toThrow(
      "édité",
    );
    expect(wp.setPublicationStatus).not.toHaveBeenCalled();
  });
});
