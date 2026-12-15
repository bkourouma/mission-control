import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { resolveBlogProfile } from "../superviseur/blog/site-profiles";
let buildKeywordBlogTopic: (typeof import("../superviseur/blog/planner"))["buildKeywordBlogTopic"];
let planNextBlogTopic: (typeof import("../superviseur/blog/planner"))["planNextBlogTopic"];
let createKeywordBlogRecommendation: (typeof import("../superviseur/collecteurs/blog"))["createKeywordBlogRecommendation"];
let createCollecteBlog: (typeof import("../superviseur/collecteurs/blog"))["createCollecteBlog"];
let formatBlogDetail: (typeof import("../superviseur/collecteurs/blog"))["formatBlogDetail"];
import type { EditorialDecision } from "./editorial";
import renderers from "./fixtures/immotopia-link-renderers.json";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";

let dir: string;
let db: typeof import("@/lib/db");
let plans: typeof import("./editorial-plan");
let editorial: typeof import("./editorial");
let site: { id: string; name: string; domain: string };
let factId: string;
const now = new Date("2026-11-20T12:00:00Z"),
  baseSha = "a".repeat(40),
  headSha = "b".repeat(40);
const profile = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
let base: Map<string, string>;
let head: Map<string, string>;
const target = "https://immotopia.cloud/service",
  source = "https://immotopia.cloud/old";
beforeAll(async () => {
  const parent = resolve(".next/implementation");
  mkdirSync(parent, { recursive: true });
  dir = mkdtempSync(join(parent, "editorial-flow-"));
  const file = join(dir, "data.db");
  writeFileSync(file, "");
  const url = "file:" + file.replace(/\\/g, "/");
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
    { env, stdio: "pipe" },
  );
  db = await import("@/lib/db");
  plans = await import("./editorial-plan");
  editorial = await import("./editorial");
  ({ buildKeywordBlogTopic, planNextBlogTopic } = await import(
    "../superviseur/blog/planner"
  ));
  ({ createKeywordBlogRecommendation, createCollecteBlog, formatBlogDetail } =
    await import("../superviseur/collecteurs/blog"));
}, 120_000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.prisma.site.deleteMany();
  await db.prisma.seoBusinessFact.deleteMany();
  site = await db.prisma.site.create({
    data: {
      name: "ImmoTopia",
      domain: "immotopia.cloud",
      scopeValue: "immotopia.cloud",
    },
  });
  const fact = await db.prisma.seoBusinessFact.create({
    data: {
      siteId: site.id,
      kind: "FEATURE",
      statement: "Gestion immobilière",
      source: "https://immotopia.cloud/",
      validatedAt: now,
      reviewAt: new Date(now.getTime() + 30 * 86400000),
    },
  });
  factId = fact.id;
  base = new Map([
    [
      "src/app/service/page.tsx",
      "export default function Page(){return <main><h1>Gestion</h1></main>}",
    ],
    [
      "src/app/old/page.tsx",
      "export default function Old(){return <main><h1>Gestion ancienne</h1></main>}",
    ],
    [
      "src/lib/blog.ts",
      "export const posts=[{slug:'existing',title:'Existing',body:'Old content'}];",
    ],
  ]);
  head = new Map(base);
});
function decision(
  action: EditorialDecision,
): Awaited<ReturnType<typeof import("./editorial").getEditorialDecision>> {
  return {
    action,
    reason: "Observation fraîche et vérifiable",
    keyword: "gestion",
    pages:
      action === "CREATE"
        ? []
        : action === "MERGE"
          ? [target, source]
          : [target],
    targetUrl: action === "CREATE" ? null : target,
    sourceUrls: ["INTERNAL_LINKS", "MERGE"].includes(action) ? [source] : [],
    mergeIntent:
      action === "MERGE"
        ? { factId, targetUrl: target, sourceUrls: [source], status: 308 }
        : null,
    evidence: {
      gscDates: ["2026-11-19"],
      rankIds: [],
      auditId: null,
      metricId: null,
      businessFactIds: [factId],
      cannibalisationPages: action === "MERGE" ? [target, source] : [],
      inventoryComplete: true,
    },
    observedImpressions: 100,
    source: "GSC",
    observedAt: "2026-11-19T00:00:00.000Z",
  };
}
const read = vi.fn(
  async (_repo: string, path: string, sha: string) =>
    (sha === baseSha ? base : head).get(path) ?? null,
);
async function prepare(action: EditorialDecision) {
  const d = decision(action);
  const topic = buildKeywordBlogTopic(profile, "gestion");
  if (action === "MERGE") {
    const fact = await db.prisma.seoBusinessFact.create({
      data: {
        siteId: site.id,
        kind: "REFERENCE",
        statement: JSON.stringify({
          editorialMerge: {
            targetUrl: target,
            sourceUrls: [source],
            status: 308,
          },
        }),
        source: "https://immotopia.cloud/strategie",
        validatedAt: now,
        reviewAt: new Date(now.getTime() + 30 * 86400000),
      },
    });
    d.mergeIntent!.factId = fact.id;
    d.evidence.businessFactIds.push(fact.id);
  }
  return plans.prepareEditorialTopic(site, topic, profile, now, {
    decision: async () => d,
    tree: async () => ({ sha: baseSha, paths: [...base.keys()] }),
    read,
    repo: async () => ({
      siteId: site.id,
      domain: site.domain,
      repo: profile.repoFullName,
      defaultBranch: "main",
    }),
  });
}
async function proof(
  topic: NonNullable<Awaited<ReturnType<typeof prepare>>>,
  files: string[],
) {
  const plan = await db.prisma.seoEditorialPlan.findUniqueOrThrow({
    where: { id: topic.editorialPlanId },
  });
  head.set(plan.manifestPath, JSON.stringify(plans.editorialManifest(plan)));
  return plans.editorialPullRequestProblem(
    { siteId: site.id, sourceRef: `blog-plan-${plan.id}` },
    profile.repoFullName,
    { headSha, files: [...files, plan.manifestPath] },
    now,
    { read, tree: async () => ({ sha: baseSha, paths: [...base.keys()] }) },
  );
}

describe("executable editorial decisions", () => {
  it("finds existing coverage in normalized H1/description even when the title does not contain the keyword", async () => {
    const audit = await db.prisma.siteAudit.create({
      data: {
        siteId: site.id,
        status: "SUCCESS",
        trigger: "MANUAL",
        finishedAt: now,
        pagesCrawled: 1,
        pagesDiscovered: 1,
      },
    });
    await db.prisma.auditPage.create({
      data: {
        auditId: audit.id,
        url: target,
        statusCode: 200,
        title: "Présentation générale",
        h1: "GESTION",
        metaDescription: "Gestion et accompagnement",
        inlinks: 3,
      },
    });
    const result = await editorial.getEditorialDecision(
      site.id,
      "gestion",
      now,
    );
    expect(result.pages).toContain(target);
    expect(result.action).toBe("ENRICH");
  });
  it("allows CREATE only with a complete inventory and an explicit validated coverage reference", async () => {
    const audit = await db.prisma.siteAudit.create({
      data: {
        siteId: site.id,
        status: "SUCCESS",
        trigger: "MANUAL",
        finishedAt: now,
        pagesCrawled: 1,
        pagesDiscovered: 1,
      },
    });
    await db.prisma.auditPage.create({
      data: {
        auditId: audit.id,
        url: "https://immotopia.cloud/autre",
        statusCode: 200,
        title: "Autre",
        h1: "Autre",
        metaDescription: "Autre sujet",
        inlinks: 3,
      },
    });
    const settings = await db.prisma.site.findUniqueOrThrow({
      where: { id: site.id },
    });
    await db.prisma.seoKeywordMetric.create({
      data: {
        query: "gestion",
        locationCode: locationCodeForCountry(settings.country)!,
        languageCode: settings.language,
        volume: 100,
        collectedAt: now,
      },
    });
    expect(
      (await editorial.getEditorialDecision(site.id, "gestion", now)).action,
    ).toBe("WAIT");
    await db.prisma.seoBusinessFact.create({
      data: {
        siteId: site.id,
        kind: "REFERENCE",
        statement: JSON.stringify({
          editorialCoverageGap: {
            keyword: "gestion",
            inventoryAuditId: audit.id,
            confirmed: true,
          },
        }),
        source: "https://immotopia.cloud/strategie",
        validatedAt: now,
        reviewAt: new Date(now.getTime() + 86400000),
      },
    });
    expect(
      (await editorial.getEditorialDecision(site.id, "gestion", now)).action,
    ).toBe("CREATE");
    await db.prisma.siteAudit.update({
      where: { id: audit.id },
      data: { pagesDiscovered: 2 },
    });
    expect(
      (await editorial.getEditorialDecision(site.id, "gestion", now)).action,
    ).toBe("WAIT");
  });
  it("rechecks the published source hashes while allowing unrelated default-branch advances", async () => {
    const topic = await prepare("ENRICH");
    const plan = await db.prisma.seoEditorialPlan.findUniqueOrThrow({
      where: { id: topic!.editorialPlanId },
    });
    head.set(plan.manifestPath, JSON.stringify(plans.editorialManifest(plan)));
    head.set(
      "src/app/service/page.tsx",
      "export default function Page(){return <main>Enrichi</main>}",
    );
    const publishedSha = "d".repeat(40),
      published = new Map(base);
    published.set("README.md", "Unrelated new revision");
    const check = () =>
      plans.editorialPullRequestProblem(
        { siteId: site.id, sourceRef: `blog-plan-${plan.id}` },
        profile.repoFullName,
        { headSha, files: ["src/app/service/page.tsx", plan.manifestPath] },
        now,
        {
          tree: async () => ({
            sha: publishedSha,
            paths: [...published.keys()],
          }),
          read: async (_repo, path, sha) =>
            sha === publishedSha
              ? (published.get(path) ?? null)
              : read(_repo, path, sha),
        },
      );
    expect(await check()).toBeNull();
    published.set(
      "src/app/service/page.tsx",
      "export default function Page(){return <main>Changed upstream</main>}",
    );
    expect(await check()).toMatch(/publié a changé/);
  });
  it("refuses matching a blog module solely by the last slug under another route or locale", async () => {
    base.delete("src/app/service/page.tsx");
    base.set(
      "src/lib/blog.ts",
      "export const posts=[{slug:'service',title:'Existing'}];",
    );
    for (const url of [
      "https://immotopia.cloud/solutions/service",
      "https://immotopia.cloud/en/blog/service",
    ]) {
      const d = { ...decision("ENRICH"), targetUrl: url, pages: [url] };
      const topic = await plans.prepareEditorialTopic(
        site,
        buildKeywordBlogTopic(profile, "gestion"),
        profile,
        now,
        {
          decision: async () => d,
          tree: async () => ({ sha: baseSha, paths: [...base.keys()] }),
          read,
          repo: async () => ({
            siteId: site.id,
            domain: site.domain,
            repo: profile.repoFullName,
            defaultBranch: "main",
          }),
        },
      );
      expect(topic).toBeNull();
    }
    expect(
      await db.prisma.seoEditorialPlan.count({
        where: { siteId: site.id, action: "WAIT" },
      }),
    ).toBeGreaterThan(0);
  });
  it("proves Immo's actual intro renderer and rejects link strings in unused fields or a changed renderer", async () => {
    const oldUrl = "https://immotopia.cloud/blog/old",
      targetUrl = "https://immotopia.cloud/blog/target";
    const before =
      "export const posts=[{slug:'old',fr:{intro:'Old text',productLinks:[]}},{slug:'target',fr:{intro:'Target',productLinks:[]}}];export const postContent=(p,locale)=>p[locale];";
    base.set("src/lib/blog.ts", before);
    for (const [path, text] of Object.entries(renderers)) base.set(path, text);
    head = new Map(base);
    const d = {
      ...decision("INTERNAL_LINKS"),
      targetUrl,
      sourceUrls: [oldUrl],
      pages: [targetUrl],
    };
    const topic = await plans.prepareEditorialTopic(
      site,
      buildKeywordBlogTopic(profile, "gestion"),
      profile,
      now,
      {
        decision: async () => d,
        tree: async () => ({ sha: baseSha, paths: [...base.keys()] }),
        read,
        repo: async () => ({
          siteId: site.id,
          domain: site.domain,
          repo: profile.repoFullName,
          defaultBranch: "main",
        }),
      },
    );
    expect(topic).not.toBeNull();
    head.set(
      "src/lib/blog.ts",
      before.replace(
        "intro:'Old text'",
        "intro:'Old text',unused:'[Target](/blog/target)'",
      ),
    );
    expect(await proof(topic!, ["src/lib/blog.ts"])).toMatch(/lien contextuel/);
    head.set(
      "src/lib/blog.ts",
      before.replace("intro:'Old text'", "intro:'See [Target](/blog/target)'"),
    );
    expect(await proof(topic!, ["src/lib/blog.ts"])).toBeNull();
    head.set(
      "src/components/inline-links.tsx",
      "export function InlineLinks(){return null}",
    );
    expect(await proof(topic!, ["src/lib/blog.ts"])).toMatch(/moteur de rendu/);
  });
  it("ENRICH preserves the actual URL and source file, removes new-article instructions and blocks an added route", async () => {
    const topic = await prepare("ENRICH");
    expect(topic).not.toBeNull();
    expect(topic!.targetUrl).toBe(target);
    expect(topic!.targetFilePath).toBe("src/app/service/page.tsx");
    expect(formatBlogDetail(topic!)).not.toContain(
      "Rédiger et intégrer un nouvel article",
    );
    expect(topic!.codeInstruction).toContain("ne créer aucun nouvel article");
    head.set(
      "src/app/service/page.tsx",
      "export default function Page(){return <main><h1>Gestion enrichie</h1></main>}",
    );
    expect(await proof(topic!, ["src/app/service/page.tsx"])).toBeNull();
    expect(
      await proof(topic!, ["src/app/service/page.tsx", "src/app/new/page.tsx"]),
    ).toMatch(/hors du plan/);
  });
  it("INTERNAL_LINKS requires a real link in each proven existing source, without changing URLs or creating articles", async () => {
    const topic = await prepare("INTERNAL_LINKS");
    expect(topic?.sourceUrls).toEqual([source]);
    expect(await proof(topic!, ["src/app/old/page.tsx"])).toMatch(
      /lien contextuel/,
    );
    head.set(
      "src/app/old/page.tsx",
      'export default function Page(){return <main><a href="/service">Gestion</a></main>}',
    );
    expect(await proof(topic!, ["src/app/old/page.tsx"])).toBeNull();
  });
  it("MERGE requires the intended target content and a real static permanent redirect from every old dedicated page", async () => {
    const topic = await prepare("MERGE");
    expect(topic?.editorialAction).toBe("MERGE");
    head.set(
      "src/app/service/page.tsx",
      "export default function Page(){return <main><h1>Gestion consolidée</h1></main>}",
    );
    head.set(
      "src/app/old/page.tsx",
      'import {redirect} from "next/navigation";export default function Page(){redirect("/service");}',
    );
    expect(
      await proof(topic!, ["src/app/service/page.tsx", "src/app/old/page.tsx"]),
    ).toMatch(/redirection permanente/);
    head.set(
      "src/app/old/page.tsx",
      'import {permanentRedirect} from "next/navigation";export default function Page(){permanentRedirect("/service");}',
    );
    expect(
      await proof(topic!, ["src/app/service/page.tsx", "src/app/old/page.tsx"]),
    ).toBeNull();
  });
  it("CREATE permits only the planned new slug and refuses a second concurrent article", async () => {
    const topic = await prepare("CREATE");
    expect(topic?.editorialAction).toBe("CREATE");
    head.set(
      "src/lib/blog.ts",
      `export const posts=[{slug:'existing',title:'Existing',body:'Old content'},{slug:'${topic!.slug}',title:'New',body:'New content'}];`,
    );
    expect(await proof(topic!, ["src/lib/blog.ts"])).toBeNull();
    head.set(
      "src/lib/blog.ts",
      head
        .get("src/lib/blog.ts")!
        .replace("];", ",{slug:'unplanned',body:'Other'}];"),
    );
    expect(await proof(topic!, ["src/lib/blog.ts"])).toMatch(
      /ajoute ou retire/,
    );
  });
  describe("cadence garantie : un nouvel article même quand une page couvre déjà le thème", () => {
    const deps = (d: ReturnType<typeof decision>) => ({
      decision: async () => d,
      tree: async () => ({ sha: baseSha, paths: [...base.keys()] }),
      read,
      repo: async () => ({
        siteId: site.id,
        domain: site.domain,
        repo: profile.repoFullName,
        defaultBranch: "main",
      }),
      guaranteed: true,
    });
    it.each(["ENRICH", "INTERNAL_LINKS", "WAIT"] as const)(
      "%s devient un CREATE sur un slug inédit, relié aux pages existantes, et la PR est acceptée",
      async (action) => {
        const topic = await plans.prepareEditorialTopic(
          site,
          buildKeywordBlogTopic(profile, "gestion", 1),
          profile,
          now,
          deps(decision(action)),
        );
        expect(topic?.editorialAction).toBe("CREATE");
        expect(topic?.slug).toBe("erreurs-gestion");
        expect(topic?.targetUrl).toBe("https://immotopia.cloud/blog/erreurs-gestion");
        expect(topic?.codeInstruction).toContain("angle DIFFÉRENT");
        head.set(
          "src/lib/blog.ts",
          `export const posts=[{slug:'existing',title:'Existing',body:'Old content'},{slug:'${topic!.slug}',title:'New',body:'New content'}];`,
        );
        expect(await proof(topic!, ["src/lib/blog.ts"])).toBeNull();
      },
    );
    it("sans observation datée, la cadence elle-même sert de preuve ; sans fait métier validé, rien n'est écrit", async () => {
      const undated = decision("WAIT");
      undated.observedAt = null;
      undated.source = null;
      const created = await plans.prepareEditorialTopic(
        site,
        buildKeywordBlogTopic(profile, "gestion", 2),
        profile,
        now,
        deps(undated),
      );
      expect(created?.editorialAction).toBe("CREATE");
      const noFacts = decision("WAIT");
      noFacts.evidence.businessFactIds = [];
      expect(
        await plans.prepareEditorialTopic(
          site,
          buildKeywordBlogTopic(profile, "gestion", 3),
          profile,
          now,
          deps(noFacts),
        ),
      ).toBeNull();
    });
    it("le plan créé par la cadence garantie est reconnu comme tel, pas un CREATE ordinaire", async () => {
      const created = await plans.prepareEditorialTopic(
        site,
        buildKeywordBlogTopic(profile, "gestion", 1),
        profile,
        now,
        deps(decision("ENRICH")),
      );
      const plan = await db.prisma.seoEditorialPlan.findUniqueOrThrow({
        where: { id: created!.editorialPlanId },
      });
      expect(plans.isGuaranteedPlan(plan)).toBe(true);
      expect(JSON.parse(plan.evidence).observedAt).toBe(now.toISOString());
      expect(plans.isGuaranteedPlan({ action: "ENRICH", evidence: plan.evidence })).toBe(false);
      expect(plans.isGuaranteedPlan({ action: "CREATE", evidence: "{}" })).toBe(false);
      expect(plans.isGuaranteedPlan({ action: "CREATE", evidence: "pas du json" })).toBe(false);
    });
    it("refuse toujours un slug déjà occupé dans le dépôt", async () => {
      base.set(
        "src/lib/blog.ts",
        "export const posts=[{slug:'guide-gestion',title:'Déjà là',body:'x'}];",
      );
      expect(
        await plans.prepareEditorialTopic(
          site,
          buildKeywordBlogTopic(profile, "gestion", 0),
          profile,
          now,
          deps(decision("ENRICH")),
        ),
      ).toBeNull();
    });
    it("sans l'option, une page existante bloque toujours la création", async () => {
      const { guaranteed: _off, ...strict } = deps(decision("ENRICH"));
      void _off;
      const topic = await plans.prepareEditorialTopic(
        site,
        buildKeywordBlogTopic(profile, "gestion"),
        profile,
        now,
        strict,
      );
      expect(topic?.editorialAction).toBe("ENRICH");
    });
  });
  it("does not accept a manifest without the planned edit, a changed head, expired plan or revoked business reference", async () => {
    const topic = await prepare("ENRICH");
    expect(await proof(topic!, [])).toMatch(/modification éditoriale réelle/);
    head.set(
      "src/app/service/page.tsx",
      "export default function Page(){return <main>Enrichi</main>}",
    );
    expect(await proof(topic!, ["src/app/service/page.tsx"])).toBeNull();
    head.delete(topic!.manifestPath!);
    expect(
      await plans.editorialPullRequestProblem(
        { siteId: site.id, sourceRef: `blog-plan-${topic!.editorialPlanId}` },
        profile.repoFullName,
        { headSha: "c".repeat(40), files: ["src/app/service/page.tsx"] },
        now,
        { read, tree: async () => ({ sha: baseSha, paths: [...base.keys()] }) },
      ),
    ).toMatch(/Manifeste/);
    await db.prisma.seoBusinessFact.update({
      where: { id: factId },
      data: { validatedAt: null },
    });
    expect(await proof(topic!, ["src/app/service/page.tsx"])).toMatch(
      /révoquées/,
    );
  });
  it("waits for explicit consolidation intent when GSC shows two competing pages", async () => {
    for (const page of [target, source])
      await db.prisma.gscRow.create({
        data: {
          siteId: site.id,
          date: "2026-11-19",
          query: "gestion",
          page,
          country: "civ",
          device: "MOBILE",
          clicks: 2,
          impressions: 30,
          position: 5,
          ctr: 2 / 30,
        },
      });
    expect(
      (await editorial.getEditorialDecision(site.id, "gestion", now)).action,
    ).toBe("WAIT");
    await db.prisma.seoBusinessFact.create({
      data: {
        siteId: site.id,
        kind: "REFERENCE",
        statement: JSON.stringify({
          editorialMerge: {
            targetUrl: target,
            sourceUrls: [source],
            status: 308,
          },
        }),
        source: "https://immotopia.cloud/strategie-editoriale",
        validatedAt: now,
        reviewAt: new Date(now.getTime() + 86400000),
      },
    });
    const ready = await editorial.getEditorialDecision(site.id, "gestion", now);
    expect(ready.action).toBe("MERGE");
    expect(ready.mergeIntent?.targetUrl).toBe(target);
  });
  it("WAIT is respected for news and manual requests, and a skipped news item stays available", async () => {
    const prepareTopic = vi.fn(async () => null);
    const topic = await planNextBlogTopic(site, {
      getNow: () => now,
      fetchNews: async () => ({
        title: "Actualité gestion",
        link: "https://news.example/article",
        snippet: "Faits",
      }),
      prepareTopic,
    });
    expect(topic).toBeNull();
    expect(prepareTopic).toHaveBeenCalledWith(
      site,
      expect.objectContaining({ type: "NEWS" }),
      expect.anything(),
      now,
      { guaranteed: true },
    );
    await expect(
      createKeywordBlogRecommendation(
        { siteId: site.id, keyword: "gestion" },
        { prepareTopic },
      ),
    ).rejects.toThrow(/Aucune action éditoriale sûre/);
    expect(
      await db.prisma.seoRecommendation.count({ where: { siteId: site.id } }),
    ).toBe(0);
    expect(
      await db.prisma.seoEditorialPlan.count({ where: { siteId: site.id } }),
    ).toBe(0);
  });
  it("manual and automatic recommendations carry the same persisted plan, actual target and action-specific instructions", async () => {
    const prepareTopic: typeof plans.prepareEditorialTopic = async (
      siteInput,
      topic,
      profileInput,
      at,
    ) =>
      plans.prepareEditorialTopic(siteInput, topic, profileInput, at, {
        decision: async () => decision("ENRICH"),
        tree: async () => ({ sha: baseSha, paths: [...base.keys()] }),
        read,
        repo: async () => ({
          siteId: site.id,
          domain: site.domain,
          repo: profile.repoFullName,
          defaultBranch: "main",
        }),
      });
    // Use the scenario's clock so its intentionally isolated reference remains fresh.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      const result = await createKeywordBlogRecommendation(
        { siteId: site.id, keyword: "gestion" },
        { prepareTopic },
      );
      expect(result.recommendation.sourceRef).toMatch(/^blog-plan-/);
      expect(result.recommendation.pageUrl).toBe(target);
      expect(result.recommendation.detail).toContain("ENRICH");
      expect(result.recommendation.detail).not.toContain(
        "Rédiger et intégrer un nouvel article",
      );
      await db.prisma.seoRecommendation.deleteMany();
      const collect = createCollecteBlog({
        prepareTopic,
        fetchNews: async () => null,
      });
      const resultAuto = await collect({
        site: { ...site, umamiWebsiteId: null, hasWordPress: false },
        now,
        since: null,
      });
      expect(resultAuto.candidates[0].sourceRef).toMatch(/^blog-plan-/);
      expect(resultAuto.candidates[0].pageUrl).toBe(target);
    } finally {
      vi.useRealTimers();
    }
  });
});
