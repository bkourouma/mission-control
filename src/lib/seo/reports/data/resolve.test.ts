import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { REPORT_SOURCES, REPORT_TEMPLATES, reportBlocksSchema, type DataBlock, type ReportBlock, type ReportSource } from "../types";
import type { ResolveContext, ResolvedDataBlock } from "./types";

/**
 * Résolution d'un rapport complet : ordre, blocs de mise en page, résolveur défaillant (injecté), puis le modèle « mensuel »
 * contre une VRAIE base SQLite temporaire vide (migrations réelles). Aucune ressource externe.
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./resolve");
let helpers: typeof import("./helpers");

const ctx: ResolveContext = { siteId: "S1", period: { start: "2026-09-01", end: "2026-09-30" }, now: new Date(2026, 9, 5, 12) };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-resolve-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  helpers = await import("./helpers");
  mod = await import("./resolve");
  await db.prisma.site.create({ data: { id: "S1", name: "Site un", domain: "un.example", scopeValue: "un.example" } });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

const blocks: ReportBlock[] = reportBlocksSchema.parse([
  { type: "heading", id: "h", text: "Titre du rapport", level: 1 },
  { type: "metric", id: "m", source: "gsc", measure: "clicks", period: "report", compare: true },
  { type: "text", id: "t", text: "Un commentaire\nsur deux lignes" },
  { type: "table", id: "tb", source: "ranks", dimension: "device", measures: ["top3"], limit: 5, sortDir: "desc" },
  { type: "line", id: "l", source: "alerts", measures: ["count"], period: "report", compare: false },
  { type: "image", id: "i1", alt: "Logo", source: "branding_logo" },
  { type: "bar", id: "b", source: "tasks", measure: "count", dimension: "status", limit: 5 },
  { type: "image", id: "i2", alt: "Schéma", source: "upload", mime: "image/png", data: "iVBORw0KGgo=" },
  { type: "donut", id: "d", source: "alerts", measure: "count", dimension: "severity", limit: 5 },
]) as ReportBlock[];

type Resolver = (b: DataBlock, c: ResolveContext) => Promise<ResolvedDataBlock>;

/** Résolveurs factices : chacun renvoie un bloc vide marqué par le nom de sa source. */
function fakeResolvers(overrides: Partial<Record<ReportSource, Resolver>> = {}): Record<ReportSource, Resolver> {
  const sources: readonly ReportSource[] = REPORT_SOURCES;
  return Object.fromEntries(sources.map((s) => [s, overrides[s] ?? (async (b: DataBlock, c: ResolveContext) => helpers.emptyDataBlock(b, c, `via ${s}`))])) as Record<ReportSource, Resolver>;
}

describe("resolveReportBlocks : blocs et ordre", () => {
  it("garde l'ordre et résout un bloc de chaque type", async () => {
    const out = await mod.resolveReportBlocks(blocks, ctx, fakeResolvers());
    expect(out.map((b) => b.id)).toEqual(blocks.map((b) => b.id));
    expect(out.map((b) => b.type)).toEqual(["heading", "metric", "text", "table", "line", "image", "bar", "image", "donut"]);
  });

  it("les blocs de mise en page passent tels quels", async () => {
    const out = await mod.resolveReportBlocks(blocks, ctx, fakeResolvers());
    expect(out[0]).toEqual({ type: "heading", id: "h", text: "Titre du rapport", level: 1 });
    expect(out[2]).toEqual({ type: "text", id: "t", text: "Un commentaire\nsur deux lignes" });
  });

  it("le logo de la structure n'a pas de contenu propre, l'image téléversée garde mime et données", async () => {
    const out = await mod.resolveReportBlocks(blocks, ctx, fakeResolvers());
    expect(out[5]).toEqual({ type: "image", id: "i1", alt: "Logo", origin: "branding_logo", mime: null, data: null });
    expect(out[7]).toEqual({ type: "image", id: "i2", alt: "Schéma", origin: "upload", mime: "image/png", data: "iVBORw0KGgo=" });
  });

  it("chaque bloc de données est confié au résolveur de sa source", async () => {
    const out = await mod.resolveReportBlocks(blocks, ctx, fakeResolvers());
    const notes = out.filter((b): b is ResolvedDataBlock => b.type !== "heading" && b.type !== "text" && b.type !== "image").map((b) => b.note);
    expect(notes).toEqual(["via gsc", "via ranks", "via alerts", "via tasks", "via alerts"]);
  });

  it("une liste vide donne une liste vide", async () => {
    expect(await mod.resolveReportBlocks([], ctx, fakeResolvers())).toEqual([]);
  });
});

describe("resolveReportBlocks : résolveur défaillant", () => {
  it("donne un bloc vide avec la mention d'indisponibilité et n'empêche pas les suivants", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await mod.resolveReportBlocks(
      blocks,
      ctx,
      fakeResolvers({
        ranks: async () => {
          throw new Error("base indisponible");
        },
      }),
    );
    expect(out).toHaveLength(blocks.length);
    expect(out[3]).toMatchObject({ type: "table", rows: [], note: helpers.UNAVAILABLE_NOTE });
    // Les blocs d'après sont résolus normalement.
    expect((out[4] as ResolvedDataBlock).note).toBe("via alerts");
    expect((out[8] as ResolvedDataBlock).note).toBe("via alerts");
  });

  it("même si la fabrication du bloc vide échoue (mesure inconnue), un bloc minimal est renvoyé", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = fakeResolvers({
      gsc: async () => {
        throw new Error("mesure inconnue");
      },
    });
    const broken = { type: "metric", id: "x", source: "gsc", measure: "mesure_disparue", period: "report", compare: true } as DataBlock;
    const out = await mod.resolveDataBlock(broken, ctx, failing);
    expect(out).toMatchObject({ type: "metric", id: "x", value: null, change: null, note: helpers.UNAVAILABLE_NOTE, column: { measure: "mesure_disparue" } });
    const brokenTable = { type: "table", id: "t", source: "gsc", dimension: "dimension_disparue", measures: ["m1", "m2"], sortDir: "desc", limit: 5, period: "report" } as DataBlock;
    const table = await mod.resolveDataBlock(brokenTable, ctx, failing);
    expect(table).toMatchObject({ type: "table", rows: [], note: helpers.UNAVAILABLE_NOTE });
    expect((table as { columns: unknown[] }).columns).toHaveLength(2);
  });

  it("le journal ne contient pas la donnée du bloc", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = reportBlocksSchema.parse([{ type: "metric", id: "m-secret", source: "gsc", measure: "clicks", title: "TITRE-CONFIDENTIEL" }])[0];
    await mod.resolveReportBlocks(
      [secret],
      ctx,
      fakeResolvers({
        gsc: async () => {
          throw new Error("échec de lecture");
        },
      }),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain("TITRE-CONFIDENTIEL");
    expect(logged).not.toContain("S1");
  });

  it("une valeur levée qui n'est pas une erreur ne fuit pas dans le journal", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await mod.resolveReportBlocks(
      [blocks[1]],
      ctx,
      fakeResolvers({
        gsc: async () => {
          throw "contenu-secret";
        },
      }),
    );
    expect((out[0] as ResolvedDataBlock).note).toBe(helpers.UNAVAILABLE_NOTE);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("contenu-secret");
  });
});

describe("resolveReportBlocks : sources de la phase 3", () => {
  const extra = reportBlocksSchema.parse([
    { type: "metric", id: "o", source: "originality", measure: "avg_score" },
    { type: "metric", id: "v", source: "ai_visibility", measure: "citation_rate" },
    { type: "metric", id: "l", source: "backlinks", measure: "total_backlinks" },
  ]) as ReportBlock[];

  it("sont enregistrées : chaque bloc est confié au résolveur de sa source", async () => {
    const out = await mod.resolveReportBlocks(extra, ctx, fakeResolvers());
    expect(out.map((b) => (b as ResolvedDataBlock).note)).toEqual(["via originality", "via ai_visibility", "via backlinks"]);
  });

  it("sur une base vide : valeurs nulles et notes « donnée non disponible »", async () => {
    const out = (await mod.resolveReportBlocks(extra, ctx)) as ResolvedDataBlock[];
    expect(out.map((b) => (b.type === "metric" ? b.value : "x"))).toEqual([null, null, null]);
    expect(out.map((b) => b.note)).toEqual([
      "Donnée non disponible : aucun texte n'a encore été analysé pour l'originalité.",
      "Donnée non disponible : aucun relevé de visibilité dans les IA n'est terminé.",
      "Donnée non disponible : aucun relevé de liens entrants n'a encore été fait.",
    ]);
  });

  it("le modèle « Contenu et originalité » se résout sans lever sur une base vide", async () => {
    const template = REPORT_TEMPLATES.content.blocks;
    const out = await mod.resolveReportBlocks(template, ctx);
    expect(out.map((b) => b.id)).toEqual(template.map((b) => b.id));
  });
});

describe("resolveReportBlocks : modèle mensuel sur une base vide", () => {
  it("renvoie autant de blocs que le modèle, sans lever, chaque bloc de données avec une note ou une valeur nulle", async () => {
    const template = REPORT_TEMPLATES.monthly.blocks;
    const out = await mod.resolveReportBlocks(template, ctx);
    expect(out).toHaveLength(template.length);
    expect(out.map((b) => b.id)).toEqual(template.map((b) => b.id));
    for (const b of out) {
      // Alertes et tâches : « aucune » est une vraie valeur (0), documentée dans leurs fichiers.
      if (b.type === "metric") expect(b.note !== null || b.value === null || (["alerts", "tasks"].includes(b.source) && b.value === 0)).toBe(true);
      else if (b.type === "table") expect(b.note !== null || b.rows.length === 0).toBe(true);
      else if (b.type === "bar" || b.type === "donut") expect(b.note !== null || b.items.length === 0).toBe(true);
      else if (b.type === "line") expect(b.note !== null || b.series.every((s) => s.points.every((p) => p.value === null))).toBe(true);
    }
  });
});
