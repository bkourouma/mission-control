import { describe, expect, it } from "vitest";
import type { SiteTextRow } from "./ports";
import { SITE_TEXT_FETCH_LIMIT, createPrismaSiteTextLoader, type SiteTextPrismaLike } from "./site-texts";

function fake(rows: SiteTextRow[]) {
  const calls: unknown[] = [];
  const client: SiteTextPrismaLike = {
    seoWritingDocument: {
      async findMany(args) {
        calls.push(args);
        return rows.map((r) => ({ ...r }));
      },
    },
  };
  return { client, calls };
}

const row: SiteTextRow = { id: "d2", title: "T", keyword: "k", content: "<p>x</p>", updatedAt: new Date("2026-01-01") };

describe("chargeur de textes du site", () => {
  it("construit la requête attendue et convertit les lignes", async () => {
    const { client, calls } = fake([row]);
    const out = await createPrismaSiteTextLoader(client)("s1", "d1", SITE_TEXT_FETCH_LIMIT);
    expect(SITE_TEXT_FETCH_LIMIT).toBe(200);
    expect(calls[0]).toEqual({
      where: { siteId: "s1", id: { not: "d1" }, status: { not: "GENERATING" }, content: { not: "" } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 200,
      select: { id: true, title: true, keyword: true, content: true, updatedAt: true },
    });
    expect(out).toEqual([row]);
  });

  it("borne la limite entre 1 et 200", async () => {
    const { client, calls } = fake([]);
    const load = createPrismaSiteTextLoader(client);
    await load("s", "d", 0);
    await load("s", "d", 5000);
    await load("s", "d", 12.7);
    expect(calls.map((c) => (c as { take: number }).take)).toEqual([1, 200, 12]);
  });
});
