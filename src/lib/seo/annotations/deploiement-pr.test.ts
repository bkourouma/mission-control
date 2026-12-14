import { describe, expect, it, vi } from "vitest";
import { annoterPrFusionnee, libelleAnnotationPr, type BaseAnnotations, type EntreeAnnotationPr } from "./deploiement-pr";

vi.mock("@/lib/db", () => ({ prisma: {} }));

const entree = (over: Partial<EntreeAnnotationPr> = {}): EntreeAnnotationPr => ({
  siteId: "s1", depot: "acme/site", numero: 42, titre: "Corrige la page tarifs", url: "https://github.com/acme/site/pull/42",
  mergedAt: new Date("2026-12-10T23:59:59Z"), commitSha: "a".repeat(40), fichiers: ["src/app/tarifs/page.tsx", "README.md"], pageUrl: "https://exemple.com/tarifs", origine: "FUSION", ...over,
});

function fauxDb(opts: { existante?: boolean; erreurCreate?: unknown } = {}) {
  const create = vi.fn(async (...args: unknown[]) => {
    void args;
    if (opts.erreurCreate) throw opts.erreurCreate;
    return { id: "ann1" };
  });
  const findFirst = vi.fn(async (...args: unknown[]) => (void args, opts.existante ? { id: "deja" } : null));
  return { create, findFirst, db: { seoChartAnnotation: { create, findFirst } } as unknown as BaseAnnotations };
}

describe("annoterPrFusionnee", () => {
  it("crée une annotation deploy datée du jour UTC de fusion", async () => {
    const { db, create } = fauxDb();
    const r = await annoterPrFusionnee(entree(), db);
    expect(r).toEqual({ cree: true, id: "ann1", ref: "pr:acme/site#42" });
    const data = (create.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ siteId: "s1", date: "2026-12-10", type: "deploy", label: "PR n°42 : Corrige la page tarifs", source: "autopilot", ref: "pr:acme/site#42", url: "https://github.com/acme/site/pull/42" });
    const detail = JSON.parse(data.detail as string);
    expect(detail).toMatchObject({ pr: 42, depot: "acme/site", mergedAt: "2026-12-10T23:59:59.000Z", pages: ["https://exemple.com/tarifs"], pagesProbables: ["/tarifs"], nombreFichiers: 2, origine: "FUSION" });
  });

  it("ne crée rien si la référence existe déjà", async () => {
    const { db, create } = fauxDb({ existante: true });
    expect(await annoterPrFusionnee(entree(), db)).toEqual({ cree: false, id: "deja", ref: "pr:acme/site#42" });
    expect(create).not.toHaveBeenCalled();
  });

  it("absorbe une course (P2002) sans exception, relance les autres erreurs", async () => {
    expect((await annoterPrFusionnee(entree(), fauxDb({ erreurCreate: { code: "P2002" } }).db)).cree).toBe(false);
    await expect(annoterPrFusionnee(entree(), fauxDb({ erreurCreate: new Error("boum") }).db)).rejects.toThrow("boum");
  });

  it("borne le détail à 2 000 caractères et refuse une URL non https", async () => {
    const { db, create } = fauxDb();
    await annoterPrFusionnee(entree({ url: "http://x.fr/pr", fichiers: Array.from({ length: 400 }, (_, i) => `src/app/${"d".repeat(150)}${i}/page.tsx`) }), db);
    const data = (create.mock.calls[0][0] as { data: { detail: string; url: string | null } }).data;
    expect(data.detail.length).toBeLessThanOrEqual(2000);
    expect(() => JSON.parse(data.detail)).not.toThrow();
    expect(data.url).toBeNull();
  });
});

describe("libelleAnnotationPr", () => {
  it("coupe à 80 caractères avec « … » et masque les secrets", () => {
    const l = libelleAnnotationPr(7, `Gros titre ${"mot ".repeat(50)}`);
    expect(l.length).toBeLessThanOrEqual(80);
    expect(l.endsWith("…")).toBe(true);
    expect(libelleAnnotationPr(7, `fuite ghp_${"a".repeat(36)}`)).not.toContain("ghp_" + "a".repeat(36));
    expect(libelleAnnotationPr(7, "  ")).toBe("PR n°7");
  });
});
