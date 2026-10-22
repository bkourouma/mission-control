import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddListItemInput, KeywordOverview } from "./types";

/** Listes de mots-clés, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let lists: typeof import("./lists");
let siteA: string;
let siteB: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-listes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  lists = await import("./lists");
  const a = await db.prisma.site.create({ data: { name: "A", domain: "a.com", scopeValue: "a.com", country: "ci", language: "fr" } });
  const b = await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } });
  siteA = a.id;
  siteB = b.id;
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const overview = (query: string, volume: number | null, collectedAt = "2026-10-01T00:00:00.000Z"): KeywordOverview => ({
  query,
  locationCode: 2250,
  languageCode: "fr",
  volume,
  globalVolume: null,
  trend: [],
  difficulty: null,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  serpFeatures: [],
  trafficPotential: null,
  parentTopic: null,
  collectedAt,
});

const item = (keyword: string, extra: Partial<AddListItemInput> = {}): AddListItemInput => ({ keyword, locationCode: 2250, languageCode: "fr", tags: [], ...extra });

const reject = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err as { status: number; code?: string; message: string };
  }
  throw new Error("une erreur était attendue");
};

describe("listes de mots-clés", () => {
  it("crée, renomme, change les étiquettes et supprime", async () => {
    const list = await lists.createKeywordList(siteA, { name: "  Mes   idées ", tags: ["Marque", "marque", "Blog"] });
    expect(list).toMatchObject({ siteId: siteA, name: "Mes idées", tags: ["marque", "blog"], itemCount: 0 });
    const renamed = await lists.updateKeywordList(siteA, list.id, { name: "Autre nom", tags: ["x"] });
    expect(renamed).toMatchObject({ name: "Autre nom", tags: ["x"] });
    // La liste ne se bloque pas elle-même.
    expect((await lists.updateKeywordList(siteA, list.id, { name: "AUTRE NOM" })).name).toBe("AUTRE NOM");
    await lists.deleteKeywordList(siteA, list.id);
    expect((await reject(lists.getKeywordList(siteA, list.id))).status).toBe(404);
  });

  it("nom unique par site sans casse ni accents, y compris sans site", async () => {
    await lists.createKeywordList(siteA, { name: "Idées" });
    const err = await reject(lists.createKeywordList(siteA, { name: " idees " }));
    expect(err).toMatchObject({ status: 409, code: "list_name_taken" });

    const other = await lists.createKeywordList(siteA, { name: "Autre" });
    expect(await reject(lists.updateKeywordList(siteA, other.id, { name: "IDÉES" }))).toMatchObject({ status: 409, code: "list_name_taken" });

    await lists.createKeywordList(null, { name: "Orpheline" });
    expect(await reject(lists.createKeywordList(null, { name: "orpheline" }))).toMatchObject({ status: 409, code: "list_name_taken" });

    // Un autre site peut avoir le même nom.
    expect((await lists.createKeywordList(siteB, { name: "Idées" })).siteId).toBe(siteB);
    expect(await reject(lists.createKeywordList(siteB, { name: "   " }))).toMatchObject({ status: 400 });
  });

  it("isolation entre sites : lecture, modification, suppression, ajout", async () => {
    const mine = await lists.createKeywordList(siteA, { name: "Privée A" });
    const orphan = await lists.createKeywordList(null, { name: "Sans site privée" });
    const added = await lists.addListItems(siteA, mine.id, [item("alpha")]);
    const itemId = added.items[0].id;

    expect((await lists.listKeywordLists(siteB)).some((l) => l.id === mine.id)).toBe(false);
    for (const call of [
      () => lists.getKeywordList(siteB, mine.id),
      () => lists.updateKeywordList(siteB, mine.id, { name: "Pris" }),
      () => lists.deleteKeywordList(siteB, mine.id),
      () => lists.addListItems(siteB, mine.id, [item("beta")]),
      () => lists.updateListItem(siteB, mine.id, itemId, { note: "x" }),
      () => lists.removeListItems(siteB, mine.id, [itemId]),
      () => lists.removeListItem(siteB, mine.id, itemId),
      () => lists.getKeywordList(siteA, orphan.id),
      () => lists.getKeywordList(null, mine.id),
    ]) {
      expect((await reject(call())).status).toBe(404);
    }
    expect((await lists.getKeywordList(siteA, mine.id)).items).toHaveLength(1);
  });

  it("fige les chiffres, compte les doublons sans remplacer l'original", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Chiffres" });
    const first = await lists.addListItems(siteA, list.id, [
      item("  Café  Abidjan ", { data: overview("café abidjan", 100), tags: ["Haut"], note: " a voir " }),
      item("café abidjan", { data: overview("café abidjan", 999) }),
      item("sans chiffres"),
    ]);
    expect(first).toMatchObject({ added: 2, alreadyPresent: 1 });
    const second = await lists.addListItems(siteA, list.id, [item("CAFÉ abidjan", { data: overview("café abidjan", 5) }), item("café abidjan", { locationCode: 2840 })]);
    expect(second).toMatchObject({ added: 1, alreadyPresent: 1 });

    const { items, list: dto } = await lists.getKeywordList(siteA, list.id);
    expect(dto.itemCount).toBe(3);
    const cafe = items.find((i) => i.keyword === "café abidjan" && i.locationCode === 2250)!;
    expect(cafe.data?.volume).toBe(100);
    expect(cafe.dataAt).toBe("2026-10-01T00:00:00.000Z");
    expect(cafe.tags).toEqual(["haut"]);
    expect(cafe.note).toBe("a voir");
    const bare = items.find((i) => i.keyword === "sans chiffres")!;
    expect(bare.data).toBeNull();
    expect(bare.dataAt).not.toBeNull();
  });

  it("relit un data illisible ou invalide comme null", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Données abîmées" });
    const base = { listId: list.id, locationCode: 2250, languageCode: "fr" };
    await db.prisma.seoKeywordListItem.createMany({
      data: [
        { ...base, keyword: "vide", data: "{}" },
        { ...base, keyword: "cassé", data: "{pas du json" },
        { ...base, keyword: "invalide", data: JSON.stringify({ query: 3 }) },
      ],
    });
    const { items } = await lists.getKeywordList(siteA, list.id);
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.data === null)).toBe(true);
  });

  it("modifie un élément, en retire, avance updatedAt, supprime en cascade", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Cascade" });
    const { items } = await lists.addListItems(siteA, list.id, [item("un"), item("deux"), item("trois")]);
    const before = (await lists.listKeywordLists(siteA)).find((l) => l.id === list.id)!;
    expect(before.itemCount).toBe(3);
    await new Promise((r) => setTimeout(r, 15));

    const updated = await lists.updateListItem(siteA, list.id, items[0].id, { tags: ["Tag"], note: "n" });
    expect(updated).toMatchObject({ tags: ["tag"], note: "n" });
    expect(await reject(lists.updateListItem(siteA, list.id, "inconnu", { note: "x" }))).toMatchObject({ status: 404 });
    const afterUpdate = (await lists.listKeywordLists(siteA)).find((l) => l.id === list.id)!;
    expect(Date.parse(afterUpdate.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));

    expect(await lists.removeListItems(siteA, list.id, [items[1].id, items[1].id, "inconnu"])).toBe(1);
    await lists.removeListItem(siteA, list.id, items[2].id);
    expect(await reject(lists.removeListItem(siteA, list.id, items[2].id))).toMatchObject({ status: 404 });
    expect((await lists.getKeywordList(siteA, list.id)).items).toHaveLength(1);

    await lists.deleteKeywordList(siteA, list.id);
    expect(await db.prisma.seoKeywordListItem.count({ where: { listId: list.id } })).toBe(0);
  });

  it("classe les listes de la plus récemment modifiée à la plus ancienne", async () => {
    const x = await lists.createKeywordList(siteB, { name: "Ordre 1" });
    await new Promise((r) => setTimeout(r, 15));
    const y = await lists.createKeywordList(siteB, { name: "Ordre 2" });
    await new Promise((r) => setTimeout(r, 15));
    await lists.addListItems(siteB, x.id, [item("touche")]);
    const ids = (await lists.listKeywordLists(siteB)).map((l) => l.id);
    expect(ids.indexOf(x.id)).toBeLessThan(ids.indexOf(y.id));
  });

  it("plafonds : 5 000 éléments par liste, 100 listes par site", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Pleine" });
    await db.prisma.seoKeywordListItem.createMany({
      data: Array.from({ length: 4999 }, (_, i) => ({ listId: list.id, keyword: `mot ${i}`, locationCode: 2250, languageCode: "fr" })),
    });
    expect((await lists.addListItems(siteA, list.id, [item("dernier")])).added).toBe(1);
    expect(await reject(lists.addListItems(siteA, list.id, [item("de trop")]))).toMatchObject({ status: 409, code: "list_full" });
    // Un doublon n'est pas une place prise.
    expect((await lists.addListItems(siteA, list.id, [item("dernier")])).alreadyPresent).toBe(1);

    const site = await db.prisma.site.create({ data: { name: "C", domain: "c.com", scopeValue: "c.com", country: "ci", language: "fr" } });
    await db.prisma.seoKeywordList.createMany({ data: Array.from({ length: 100 }, (_, i) => ({ siteId: site.id, name: `Liste ${i}` })) });
    expect(await reject(lists.createKeywordList(site.id, { name: "Une de trop" }))).toMatchObject({ status: 409, code: "list_full" });
  }, 60_000);
});
