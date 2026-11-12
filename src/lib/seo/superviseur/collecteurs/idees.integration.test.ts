import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur d'idées contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./idees");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-idees-"));
  const url = toUrl(join(dir, "collecte.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  mod = await import("./idees");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-01T08:00:00.000Z");
const T1 = new Date("2026-10-02T08:00:00.000Z");
const T2 = new Date("2026-10-03T08:00:00.000Z");

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ctxOf = (id: string, over: Partial<CollectContext> = {}, site: Partial<CollectSite> = {}): CollectContext => ({
  site: { id, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...site },
  now: T2,
  since: null,
  ...over,
});

let n = 0;
const mkIdea = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoIdea.create({
    data: {
      siteId,
      type: "technical",
      source: "audit",
      dedupKey: `idee:${siteId}:${++n}`,
      title: "Idée",
      priority: "medium",
      status: "NEW",
      createdAt: T0,
      updatedAt: T0,
      lastSeenAt: T0,
      ...over,
    },
  });

describe("collecteIdees", () => {
  it("cas nominal : champs, priorités, types d'action et tri", async () => {
    const site = await mkSite();
    const basse = await mkIdea(site.id, { type: "links", priority: "low", title: "Obtenir des liens" });
    const haute = await mkIdea(site.id, {
      type: "technical",
      priority: "high",
      title: "Compresser les images",
      page: "https://exemple.com/produits",
      rationale: JSON.stringify({ clics: 120, position: 8.5, note: "forte marge" }),
    });
    const contenu = await mkIdea(site.id, { type: "content", priority: "medium", title: "Écrire un article", keyword: "avocat paris" });
    const ux = await mkIdea(site.id, { type: "ux", priority: "medium", title: "Simplifier le menu" });
    const strat = await mkIdea(site.id, { type: "strategy", priority: "medium", title: "Cibler un nouveau marché" });

    const r = await mod.collecteIdees(ctxOf(site.id));
    expect(r.source).toBe("IDEA");
    expect(r.unchanged).toBe(false);
    expect(r.candidates).toHaveLength(5);
    expect(r.candidates[0].sourceRef).toBe(haute.id);
    expect(r.candidates[4].sourceRef).toBe(basse.id);
    expect(r.candidates.map((c) => c.priority)).toEqual(["HIGH", "MEDIUM", "MEDIUM", "MEDIUM", "LOW"]);

    const h = r.candidates[0];
    expect(h).toMatchObject({ siteId: site.id, source: "IDEA", title: "Compresser les images", pageUrl: "https://exemple.com/produits", kind: "CODE" });
    expect(h.key).toMatch(/^idee:/);
    expect(h.rationale).toBe("clics : 120 ; position : 8.5 ; note : forte marge");

    const kind = (id: string) => r.candidates.find((c) => c.sourceRef === id)!.kind;
    expect(kind(contenu.id)).toBe("CODE");
    expect(kind(ux.id)).toBe("CODE");
    expect(kind(strat.id)).toBe("EXTERNAL_MANUAL");
    expect(kind(basse.id)).toBe("EXTERNAL_MANUAL");
    expect(r.candidates.find((c) => c.sourceRef === contenu.id)!.detail).toContain("avocat paris");
  });

  it("contentKind : brouillon WordPress pour content, semantic, serp_features", async () => {
    const site = await mkSite();
    const ids = await Promise.all(["content", "semantic", "serp_features", "technical"].map((type) => mkIdea(site.id, { type })));
    const r = await mod.collecteIdees(ctxOf(site.id, {}, { hasWordPress: true }));
    const kinds = ids.map((i) => r.candidates.find((c) => c.sourceRef === i.id)!.kind);
    expect(kinds).toEqual(["WORDPRESS_DRAFT", "WORDPRESS_DRAFT", "WORDPRESS_DRAFT", "CODE"]);
  });

  it("ignore les idées TASKED, DISMISSED et celles d'un autre site", async () => {
    const site = await mkSite();
    const autre = await mkSite("autre.com");
    await mkIdea(site.id, { status: "TASKED" });
    await mkIdea(site.id, { status: "DISMISSED" });
    await mkIdea(site.id, { dedupKey: `news:${site.id}:actu-1`, title: "Actu blog" });
    await mkIdea(autre.id);
    const gardee = await mkIdea(site.id);
    const r = await mod.collecteIdees(ctxOf(site.id));
    expect(r.candidates.map((c) => c.sourceRef)).toEqual([gardee.id]);
  });

  it("rationale illisible : texte vide, pas d'erreur", async () => {
    const site = await mkSite();
    await mkIdea(site.id, { rationale: "pas du json{" });
    await mkIdea(site.id, { rationale: "[1,2]" });
    const r = await mod.collecteIdees(ctxOf(site.id));
    expect(r.candidates.map((c) => c.rationale)).toEqual(["", ""]);
  });

  it("site sans idée : aucune candidate", async () => {
    const site = await mkSite();
    expect(await mod.collecteIdees(ctxOf(site.id))).toEqual({ source: "IDEA", unchanged: false, candidates: [] });
  });

  it("clés stables entre deux lectures et après une mise à jour de l'idée", async () => {
    const site = await mkSite();
    const idee = await mkIdea(site.id);
    const a = await mod.collecteIdees(ctxOf(site.id));
    const b = await mod.collecteIdees(ctxOf(site.id));
    expect(b.candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));
    await db.prisma.seoIdea.update({ where: { id: idee.id }, data: { lastSeenAt: T2, title: "Idée mise à jour" } });
    const c = await mod.collecteIdees(ctxOf(site.id));
    expect(c.candidates.map((x) => x.key)).toEqual(a.candidates.map((x) => x.key));
  });

  it("since : inchangé quand rien n'a bougé, relu quand une idée change (même écartée)", async () => {
    const site = await mkSite();
    const idee = await mkIdea(site.id);
    expect(await mod.collecteIdees(ctxOf(site.id, { since: T1 }))).toEqual({ source: "IDEA", unchanged: true, candidates: [] });

    await db.prisma.seoIdea.update({ where: { id: idee.id }, data: { lastSeenAt: T2 } });
    const vue = await mod.collecteIdees(ctxOf(site.id, { since: T1 }));
    expect(vue.unchanged).toBe(false);
    expect(vue.candidates).toHaveLength(1);

    await db.prisma.seoIdea.update({ where: { id: idee.id }, data: { status: "DISMISSED" } }); // updatedAt passe à maintenant
    const ecartee = await mod.collecteIdees(ctxOf(site.id, { since: T1 }));
    expect(ecartee.unchanged).toBe(false);
    expect(ecartee.candidates).toEqual([]);
  });
});
