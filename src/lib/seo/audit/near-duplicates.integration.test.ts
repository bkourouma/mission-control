import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";
import { makePage } from "./checks-logic-testkit";

/** Chargeur de quasi-doublons contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let data: typeof import("./checks-logic-data");
let siteId: string;
let auditId: string;

const H = "https://exemple.com";
const A = "0123456789abcdef";
const A_NEAR = "0123456789abcdee"; // distance 1
const FAR = "fedcba9876543210";
const PARAMS = { maxDistance: 3, minWords: 50 };

beforeAll(async () => {
  t = await openTestDb("mc-near-dup-");
  data = await import("./checks-logic-data");
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  auditId = (await seedAudit(t, siteId)).id;
});

describe("loadNearDuplicateIndex", () => {
  it("relie deux pages indexables à empreintes proches et contentHash différents, par lots de 2", async () => {
    const ids = await seedPages(t, auditId, [
      { url: `${H}/a`, simhash: A, wordCount: 300 },
      { url: `${H}/b`, simhash: A_NEAR, wordCount: 300 },
      { url: `${H}/c`, simhash: FAR, wordCount: 300 },
      { url: `${H}/d`, simhash: null, wordCount: 300 },
    ]);
    const idx = await data.loadNearDuplicateIndex(auditId, PARAMS, 2);
    expect([...idx.keys()].sort()).toEqual([ids.get(`${H}/a`)!, ids.get(`${H}/b`)!].sort());
    expect(idx.get(ids.get(`${H}/a`)!)).toEqual({ twinUrl: `${H}/b`, distance: 1, similarPages: 1 });
    expect(idx.get(ids.get(`${H}/b`)!)).toEqual({ twinUrl: `${H}/a`, distance: 1, similarPages: 1 });
  });

  it("écarte les doublons exacts, les pages courtes, noindex, canoniques ailleurs, en erreur, bloquées, et les autres audits", async () => {
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/a`, simhash: A, wordCount: 300 }]);
    await seedPages(t, auditId, [
      { url: `${H}/a`, simhash: A, wordCount: 300 },
      { url: `${H}/exact`, simhash: A, wordCount: 300, contentHash: `hash-${H}/a` },
      { url: `${H}/court`, simhash: A, wordCount: 49 },
      { url: `${H}/noindex`, simhash: A, wordCount: 300, indexable: false, robotsMeta: "noindex" },
      { url: `${H}/ailleurs`, simhash: A, wordCount: 300, canonical: `${H}/a` },
      { url: `${H}/404`, simhash: A, wordCount: 300, statusCode: 404, indexable: false },
      { url: `${H}/bloquee`, simhash: A, wordCount: 300, blockedByRobots: true, indexable: false, statusCode: null },
    ]);
    const idx = await data.loadNearDuplicateIndex(auditId, PARAMS);
    // Seule `/exact` est candidate à côté de `/a`, mais c'est un doublon exact : aucune jumelle.
    expect(idx.size).toBe(0);
  });

  it("applique les seuils effectifs (distance, nombre de mots)", async () => {
    const ids = await seedPages(t, auditId, [
      { url: `${H}/a`, simhash: A, wordCount: 120 },
      { url: `${H}/b`, simhash: A_NEAR, wordCount: 120 },
    ]);
    expect((await data.loadNearDuplicateIndex(auditId, { maxDistance: 0, minWords: 50 })).size).toBe(0);
    expect((await data.loadNearDuplicateIndex(auditId, { maxDistance: 3, minWords: 200 })).size).toBe(0);
    expect((await data.loadNearDuplicateIndex(auditId, { maxDistance: 1, minWords: 120 })).has(ids.get(`${H}/a`)!)).toBe(true);
  });

  it("audit sans page ou sans empreinte (audit antérieur) : index vide, aucun plantage", async () => {
    expect((await data.loadNearDuplicateIndex(auditId, PARAMS)).size).toBe(0);
    await seedPages(t, auditId, [{ url: `${H}/a`, wordCount: 300 }, { url: `${H}/b`, wordCount: 300 }]);
    expect((await data.loadNearDuplicateIndex(auditId, PARAMS)).size).toBe(0);
  });
});

describe("collectTargetUrls (canonical-chain)", () => {
  it("inclut la cible de la canonique, pour que sa propre canonique soit lue", () => {
    const urls = data.collectTargetUrls([{ ...makePage({ url: `${H}/a`, canonical: `${H}/b` }) }]);
    expect(urls.has(`${H}/b`)).toBe(true);
  });
});
