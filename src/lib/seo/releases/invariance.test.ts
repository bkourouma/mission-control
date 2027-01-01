import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Vraie base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let checkups: typeof import("./checkups");

const DAY = 86_400_000;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-releases-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  checkups = await import("./checkups");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoReleaseActivation.deleteMany();
  await p.seoChartAnnotation.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let n = 0;
const uid = () => `x${++n}`;

async function mkSite(over: { archivedAt?: Date } = {}) {
  const domain = `${uid()}.test`;
  return db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...over } });
}

async function mkKeyword(siteId: string, query: string, over: { page?: string; status?: "TRACKED" | "PROPOSED"; locationCode?: number } = {}) {
  return db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "d.test", query, status: "TRACKED", ...over } });
}

let week = 0;
async function mkCheck(keywordId: string, siteId: string, at: Date, over: { device?: string; position?: number | null; url?: string | null; status?: string; locationCode?: number; languageCode?: string } = {}) {
  return db.prisma.seoRankCheck.create({
    data: { keywordId, siteId, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: `w${++week}`, checkedAt: at, position: 5, results: '[[1,"secret-results.test"]]', ...over },
  });
}

async function mkAnnotation(siteId: string, numero: number, mergedAt: Date, pages: string[], pagesProbables: string[] = [], depot = "Acme/Site") {
  return db.prisma.seoChartAnnotation.create({
    data: {
      siteId, date: mergedAt.toISOString().slice(0, 10), type: "deploy", source: "autopilot", label: `PR n°${numero} : Nouvelle page`,
      url: `https://github.com/${depot}/pull/${numero}`, ref: `pr:${depot}#${numero}`,
      detail: JSON.stringify({ pr: numero, depot, mergedAt: mergedAt.toISOString(), pages, pagesProbables }),
    },
  });
}

const activate = (at: Date) => db.prisma.seoReleaseActivation.create({ data: { id: "default", activatedAt: at } });

const NOW = new Date("2027-03-20T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

describe("invariant : suivi des mises en ligne sans dépense", () => {
  it("un passage complet (référence puis J+7 et J+28) ne fait aucun appel réseau ni aucune dépense DataForSEO", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("réseau interdit")));
    vi.stubGlobal("fetch", fetchSpy);
    await activate(ago(40));
    const site = await mkSite();
    const k = await mkKeyword(site.id, "a", { page: "/a" });
    await mkCheck(k.id, site.id, ago(36));
    await mkCheck(k.id, site.id, ago(20));
    await mkCheck(k.id, site.id, ago(1));
    await mkAnnotation(site.id, 1, ago(30), ["/a"]);
    expect(await checkups.runReleaseCheckupsTick(NOW)).toEqual({ created: 1, evaluated: 2, errors: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    vi.unstubAllGlobals();
  });

  it("aucun fichier de releases/ n'importe un client ou une fonction de relevé payant", () => {
    const folder = join(process.cwd(), "src/lib/seo/releases");
    const files = readdirSync(folder).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    expect(files).toEqual(expect.arrayContaining(["baseline.ts", "checkups.ts", "detect.ts", "view.ts"]));
    for (const file of files) {
      const source = readFileSync(join(folder, file), "utf8");
      const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["'][^"']+["']|\b(?:import|require)\(\s*["'][^"']+["']\s*\)/gms)].map((m) => m[0]);
      for (const statement of imports) {
        expect(statement, file).not.toMatch(/dataforseo|DataForSeoClient|requestOnDemandRanks|getRankClient|enqueueAutomaticMeasure|rank-on-demand|rank-collect/i);
      }
    }
  });
});
