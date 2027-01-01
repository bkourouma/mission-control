import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import type { EvalInput, OpenAlertRef } from "./eval-types";
import { competitorAheadKey, customAlertKey, DEFAULT_SITE_ALERT_SETTINGS, digestKey, leaveTop10Key, positionDropBatchKey, positionDropKey, type SeoAlertRuleDto, type SiteAlertSettings } from "./types";

/** Évaluateur des alertes de positions de bout en bout, contre une SQLite temporaire. */

let t: TestDb;
let ev: typeof import("./rank-eval");
const LOC = 2384;
const W0 = "2026-10-12";
const W1 = "2026-10-19";
const NOW_MONDAY = new Date("2026-10-19T08:00:00Z");
const NOW_WEDNESDAY = new Date("2026-10-21T12:00:00Z");
const NOW_NEXT_MONDAY = new Date("2026-10-26T08:00:00Z");

beforeAll(async () => {
  t = await openTestDb("mc-alerts-rank-eval-");
  ev = await import("./rank-eval");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  const p = t.db.prisma;
  await p.seoAlert.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let seq = 0;
async function keyword(siteId: string, query: string, over: Record<string, unknown> = {}) {
  seq++;
  return t.db.prisma.seoKeyword.create({ data: { siteId: `umami-e${seq}`, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", ...over } });
}
/** Page de résultats lue, sans le site : un relevé sans position est alors une vraie absence du top 100. */
const READ = JSON.stringify([[1, "autre.com"]]);
async function check(siteId: string, keywordId: string, weekStart: string, position: number | null, over: Record<string, unknown> = {}) {
  return t.db.prisma.seoRankCheck.create({
    data: { siteId, keywordId, device: "mobile", locationCode: LOC, languageCode: "fr", weekStart, position, url: position === null ? null : "https://exemple.com/p", ...(position === null ? { results: READ } : {}), ...over },
  });
}
/**
 * Recoupe la baisse mobile de W0 à W1 : la position d'avant est vue une seconde fois (relevé mobile du 5), et l'ordinateur
 * montre aussi la baisse de W0 à W1 (sans relevé S-2, il ne produit lui-même aucune alerte).
 */
async function confirmDrop(siteId: string, keywordId: string, before: number, after: number | null, over: Record<string, unknown> = {}) {
  await check(siteId, keywordId, "2026-10-05", before);
  await check(siteId, keywordId, W0, before, { device: "desktop", ...over });
  await check(siteId, keywordId, W1, after, { device: "desktop", ...over });
}
const settings = (over: Partial<SiteAlertSettings> = {}): SiteAlertSettings => ({ ...DEFAULT_SITE_ALERT_SETTINGS, ...over });
function input(site: { id: string; name: string; domain: string }, over: Partial<EvalInput> = {}): EvalInput {
  return { site: { id: site.id, name: site.name, domain: site.domain }, settings: settings(), rules: [], openAlerts: [], now: NOW_MONDAY, ...over };
}
const rule = (siteId: string, over: Partial<SeoAlertRuleDto> & { id: string }): SeoAlertRuleDto => ({
  siteId,
  name: "Surveillance",
  target: "keyword",
  keywordId: null,
  tag: null,
  condition: "drop",
  threshold: 3,
  device: null,
  enabled: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
const kinds = (r: { candidates: { kind: string }[] }) => r.candidates.map((c) => c.kind).sort();

describe("evaluateRankAlerts", () => {
  it("expose les types gérés", () => {
    expect([...ev.RANK_EVAL_KINDS]).toEqual(["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "cannibalisation", "custom", "digest"]);
  });

  it("chute de position, concurrent devant et récapitulatif, de bout en bout ; la sortie du top 10 ne double pas la chute", async () => {
    const site = await seedSite(t);
    await t.db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    const a = await keyword(site.id, "chute", { tags: JSON.stringify(["prioritaire"]) });
    const b = await keyword(site.id, "stable");
    const results = (rival: number) => JSON.stringify([[rival, "rival.com"]]);
    await check(site.id, a.id, W0, 4, { results: results(9) });
    await check(site.id, a.id, W1, 14, { results: results(6) });
    await check(site.id, b.id, W0, 3);
    await check(site.id, b.id, W1, 3);

    // Un seul relevé en baisse : rien d'autre que le récapitulatif.
    expect(kinds(await ev.evaluateRankAlerts(input(site)))).toEqual(["digest"]);

    await confirmDrop(site.id, a.id, 4, 14);
    const r = await ev.evaluateRankAlerts(input(site));
    expect(kinds(r)).toEqual(["competitor_ahead", "digest", "position_drop"]);
    const keys = r.candidates.map((c) => c.dedupKey);
    expect(keys).toContain(positionDropKey({ siteId: site.id, keywordId: a.id, device: "mobile", weekStart: W1 }));
    expect(keys).toContain(competitorAheadKey({ siteId: site.id, keywordId: a.id, device: "mobile", domain: "rival.com", weekStart: W1 }));
    expect(keys).toContain(digestKey({ siteId: site.id, weekStart: W1 }));
    expect(r.keepKeys).toEqual([]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("est idempotent : même entrée, mêmes clés", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "chute");
    await check(site.id, a.id, W0, 4);
    await check(site.id, a.id, W1, 14);
    const one = await ev.evaluateRankAlerts(input(site));
    const two = await ev.evaluateRankAlerts(input(site));
    expect(two).toEqual(one);
  });

  it("interrupteurs éteints : aucun candidat de ce type, ni clé gardée", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "chute", { tags: JSON.stringify(["prioritaire"]) });
    await check(site.id, a.id, W0, 4);
    await check(site.id, a.id, W1, 14);
    await confirmDrop(site.id, a.id, 4, 14);
    const openDrop: OpenAlertRef = { dedupKey: positionDropKey({ siteId: site.id, keywordId: a.id, device: "mobile", weekStart: W0 }), kind: "position_drop", subject: "chute", detail: { before: 2, after: 9 }, ruleId: null };

    const noDrop = await ev.evaluateRankAlerts(input(site, { settings: settings({ positionDrop: false }), openAlerts: [openDrop] }));
    expect(kinds(noDrop)).toEqual(["digest", "leave_top10"]);
    expect(noDrop.keepKeys).toEqual([]);

    const noLeave = await ev.evaluateRankAlerts(input(site, { settings: settings({ leaveTop10: false, weeklyDigest: false }) }));
    expect(kinds(noLeave)).toEqual(["position_drop"]);

    const off = await ev.evaluateRankAlerts(input(site, { settings: settings({ enabled: false }), openAlerts: [openDrop], rules: [rule(site.id, { id: "r", keywordId: a.id })] }));
    expect(off).toEqual({ candidates: [], keepKeys: [] });

    const allOff = await ev.evaluateRankAlerts(input(site, { settings: settings({ positionDrop: false, leaveTop10: false, competitorAhead: false, weeklyDigest: false }), openAlerts: [openDrop] }));
    expect(allOff).toEqual({ candidates: [], keepKeys: [] });
  });

  it("garde les alertes encore vraies (et celles avec 1 seul relevé rétabli par hystérésis), puis résout après 2 relevés OK rétablis", async () => {
    const site = await seedSite(t);
    const still = await keyword(site.id, "toujours-bas", { tags: JSON.stringify(["prioritaire"]) });
    const recovered = await keyword(site.id, "remonte", { tags: JSON.stringify(["prioritaire"]) });
    const gone = await keyword(site.id, "retire", { tags: JSON.stringify(["prioritaire"]) });
    const untracked = await keyword(site.id, "plus-suivi", { tags: JSON.stringify(["prioritaire"]), status: "REJECTED" });
    // Semaine du 12 : chute constatée (4 -> 14). Semaine du 19 : "remonte" repasse à 5 (1er relevé OK rétabli).
    for (const [k, w0, w1] of [
      [still, 14, 15],
      [recovered, 14, 5],
    ] as const) {
      await check(site.id, k.id, "2026-10-05", 4);
      await check(site.id, k.id, W0, w0);
      await check(site.id, k.id, W1, w1);
    }
    await check(site.id, gone.id, W0, 14);
    await check(site.id, untracked.id, W0, 14);
    await check(site.id, untracked.id, W1, 15);

    const open = (k: { id: string }, kind: "position_drop" | "leave_top10", detail = {}): OpenAlertRef => ({
      dedupKey: (kind === "position_drop" ? positionDropKey : leaveTop10Key)({ siteId: site.id, keywordId: k.id, device: "mobile", weekStart: W0 }),
      kind,
      subject: "x",
      detail,
      ruleId: null,
    });
    const openAlerts = [
      open(still, "position_drop", { before: 4, after: 14 }),
      open(still, "leave_top10"),
      open(recovered, "position_drop", { before: 4, after: 14 }),
      open(recovered, "leave_top10"),
      open(gone, "position_drop", { before: 4, after: 14 }),
      open(untracked, "position_drop", { before: 4, after: 14 }),
      { dedupKey: digestKey({ siteId: site.id, weekStart: W0 }), kind: "digest" as const, subject: "s", detail: {}, ruleId: null },
    ];
    // À W1 : "remonte" n'a qu'1 relevé OK rétabli -> hystérésis : reste gardé avec keepCurrent = 5 !
    const r1 = await ev.evaluateRankAlerts(input(site, { openAlerts }));
    expect(r1.keepKeys.sort()).toEqual(
      [
        open(still, "position_drop").dedupKey,
        open(recovered, "position_drop").dedupKey,
        open(gone, "position_drop", { before: 4, after: 14 }).dedupKey,
      ].sort(),
    );
    // Une sortie du top 10 ouverte à côté d'une chute ouverte est un doublon : close sans message.
    expect(r1.resolveCauses).toMatchObject({ [open(still, "leave_top10").dedupKey]: "duplicate", [open(recovered, "leave_top10").dedupKey]: "duplicate" });
    expect(r1.keepCurrent?.[open(still, "position_drop").dedupKey]).toBe(15);
    expect(r1.keepCurrent?.[open(recovered, "position_drop").dedupKey]).toBe(5);
    const candidateKeys = new Set(r1.candidates.map((c) => c.dedupKey));
    expect(r1.keepKeys.some((k) => candidateKeys.has(k))).toBe(false);

    // Semaine du 26 : 2e relevé OK consécutif rétabli pour "remonte" (pos 4) -> ses alertes ne sont plus gardées (auto-résolution).
    await check(site.id, still.id, "2026-10-26", 16);
    await check(site.id, recovered.id, "2026-10-26", 4);
    const r2 = await ev.evaluateRankAlerts(input(site, { openAlerts, now: NOW_NEXT_MONDAY }));
    expect(r2.keepKeys.sort()).toEqual(
      [open(still, "position_drop").dedupKey, open(gone, "position_drop", { before: 4, after: 14 }).dedupKey].sort(),
    );
    expect(r2.keepCurrent?.[open(still, "position_drop").dedupKey]).toBe(16);
  });

  it("mot-clé pas encore relevé cette semaine : ses alertes restent ouvertes ; résolues après 2 relevés OK consécutifs rétablis", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "en-attente", { tags: JSON.stringify(["prioritaire"]) });
    const b = await keyword(site.id, "deja-releve");
    await check(site.id, a.id, W0, 14);
    await check(site.id, b.id, W0, 3);
    await check(site.id, b.id, W1, 3); // la collecte de la semaine a commencé : "en-attente" n'a pas encore son relevé du 19
    const mk = (kind: "position_drop" | "leave_top10" | "custom" | "competitor_ahead", extra: Record<string, unknown> = {}): OpenAlertRef => {
      const base = { siteId: site.id, keywordId: a.id, device: "mobile" as const, weekStart: W0 };
      const dedupKey =
        kind === "position_drop" ? positionDropKey(base) : kind === "leave_top10" ? leaveTop10Key(base) : kind === "competitor_ahead" ? competitorAheadKey({ ...base, domain: "rival.com" }) : customAlertKey({ ...base, ruleId: "r1" });
      return { dedupKey, kind, subject: "en-attente", detail: { before: 4, after: 14 }, ruleId: kind === "custom" ? "r1" : null, ...extra };
    };
    const openAlerts = [mk("position_drop"), mk("leave_top10"), mk("custom"), mk("competitor_ahead")];
    const rules = [rule(site.id, { id: "r1", keywordId: a.id, condition: "drop", threshold: 4 })];
    await t.db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    const waiting = await ev.evaluateRankAlerts(input(site, { openAlerts, rules }));
    // La sortie du top 10 double la chute ouverte : elle seule est close.
    const gardees = openAlerts.filter((o) => o.kind !== "leave_top10").map((o) => o.dedupKey).sort();
    expect(waiting.keepKeys.sort()).toEqual(gardees);
    // Interrupteur éteint : plus rien n'est gardé pour ce type (l'enregistrement résoudra).
    const noDrop = await ev.evaluateRankAlerts(input(site, { openAlerts, rules, settings: settings({ positionDrop: false }) }));
    expect(noDrop.keepKeys).not.toContain(openAlerts[0].dedupKey);
    // Règle personnalisée supprimée : son alerte n'est plus gardée.
    const noRule = await ev.evaluateRankAlerts(input(site, { openAlerts, rules: [] }));
    expect(noRule.keepKeys).not.toContain(openAlerts[2].dedupKey);
    // 1er relevé OK rétabli (W1 = 3) : hystérésis maintient ouvert avec detail.current = 3.
    await check(site.id, a.id, W1, 3);
    const firstOk = await ev.evaluateRankAlerts(input(site, { openAlerts: openAlerts.slice(0, 2), rules }));
    expect(firstOk.keepKeys).toEqual([openAlerts[0].dedupKey]);
    expect(firstOk.keepCurrent?.[openAlerts[0].dedupKey]).toBe(3);
    // 2e relevé OK consécutif rétabli (2026-10-26 = 3) : résolues automatiquement.
    await check(site.id, a.id, "2026-10-26", 3);
    await check(site.id, b.id, "2026-10-26", 3);
    const done = await ev.evaluateRankAlerts(input(site, { openAlerts: openAlerts.slice(0, 2), rules, now: NOW_NEXT_MONDAY }));
    expect(done.keepKeys).toEqual([]);
  });

  it("une alerte déjà recréée par ce passage ne figure pas dans keepKeys", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "chute");
    await check(site.id, a.id, W0, 4);
    await check(site.id, a.id, W1, 14);
    await confirmDrop(site.id, a.id, 4, 14);
    const same: OpenAlertRef = { dedupKey: positionDropKey({ siteId: site.id, keywordId: a.id, device: "mobile", weekStart: W1 }), kind: "position_drop", subject: "chute", detail: { before: 4, after: 14, weekStart: W1 }, ruleId: null };
    const r = await ev.evaluateRankAlerts(input(site, { openAlerts: [same] }));
    expect(r.candidates.map((c) => c.dedupKey)).toContain(same.dedupKey);
    expect(r.keepKeys).toEqual([]);
  });

  it("un relevé isolé ne déclenche rien ; l'alerte part au second relevé du même appareil, depuis la position de départ", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "logiciel promoteur", { tags: JSON.stringify(["prioritaire"]) });
    const only = settings({ weeklyDigest: false });
    // Ordinateur : 1, 1, puis 46 la semaine du 19. Mobile : toujours 2e ou 3e.
    for (const [week, desktop, mobile] of [
      ["2026-10-05", 1, 3],
      [W0, 1, 3],
      [W1, 46, 2],
    ] as const) {
      await check(site.id, a.id, week, desktop, { device: "desktop" });
      await check(site.id, a.id, week, mobile);
    }
    const first = await ev.evaluateRankAlerts(input(site, { settings: only }));
    expect(first).toEqual({ candidates: [], keepKeys: [] });

    // Semaine suivante : l'ordinateur reste loin, le mobile ne bouge toujours pas.
    await check(site.id, a.id, "2026-10-26", 44, { device: "desktop" });
    await check(site.id, a.id, "2026-10-26", 2);
    const second = await ev.evaluateRankAlerts(input(site, { settings: only, now: new Date("2026-10-26T08:00:00Z") }));
    expect(kinds(second)).toEqual(["position_drop"]);
    const drop = second.candidates.find((c) => c.kind === "position_drop")!;
    expect(drop.dedupKey).toBe(positionDropKey({ siteId: site.id, keywordId: a.id, device: "desktop", weekStart: "2026-10-26" }));
    expect(drop.title).toBe("« logiciel promoteur » perd 43 places sur ordinateur (position 1 vers position 44)");
    expect(drop.detail).toMatchObject({ before: 1, after: 44 });
  });

  it("un relevé sans position dont la page de résultats n'a pas été lue n'est pas une sortie du top 100", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "illisible", { tags: JSON.stringify(["prioritaire"]) });
    for (const device of ["mobile", "desktop"]) {
      await check(site.id, a.id, "2026-10-05", 2, { device });
      await check(site.id, a.id, W0, 2, { device });
      await check(site.id, a.id, W1, null, { device, results: "[]" });
    }
    const only = settings({ weeklyDigest: false });
    const open: OpenAlertRef = { dedupKey: positionDropKey({ siteId: site.id, keywordId: a.id, device: "mobile", weekStart: W0 }), kind: "position_drop", subject: "illisible", detail: { before: 2, after: 30 }, ruleId: null };
    const unread = await ev.evaluateRankAlerts(input(site, { settings: only, openAlerts: [open] }));
    // Aucune alerte, et l'alerte déjà ouverte attend un relevé exploitable.
    expect(unread).toEqual({ candidates: [], keepKeys: [open.dedupKey] });

    // Les mêmes relevés, page de résultats lue cette fois : le site est absent sur les deux appareils (1 seul relevé -> plafonné warning).
    await t.db.prisma.seoRankCheck.updateMany({ where: { keywordId: a.id, weekStart: W1 }, data: { results: READ } });
    const read = await ev.evaluateRankAlerts(input(site, { settings: only }));
    expect(kinds(read)).toEqual(["position_drop", "position_drop"]);
    expect(read.candidates.every((c) => c.severity === "warning")).toBe(true);
    expect(read.candidates.every((c) => (c.detail.note ?? "").includes("sur un seul relevé"))).toBe(true);
  });

  it("règles personnalisées : actives seulement, orphelines ignorées, deux appareils", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "kw", { tags: JSON.stringify(["blog"]) });
    for (const device of ["mobile", "desktop"]) {
      await check(site.id, a.id, W0, 5, { device });
      await check(site.id, a.id, W1, 9, { device });
    }
    const rules = [
      rule(site.id, { id: "r-kw", keywordId: a.id, condition: "drop", threshold: 4 }),
      rule(site.id, { id: "r-tag", name: "Blog", target: "tag", tag: "blog", condition: "leave_top", threshold: 5, device: "mobile" }),
      rule(site.id, { id: "r-orphan", keywordId: "disparu" }),
      rule(site.id, { id: "r-off", keywordId: a.id, enabled: false }),
    ];
    const r = await ev.evaluateRankAlerts(input(site, { rules, settings: settings({ positionDrop: false, leaveTop10: false, competitorAhead: false, weeklyDigest: false }) }));
    const keys = r.candidates.map((c) => c.dedupKey).sort();
    expect(keys).toEqual(
      [
        customAlertKey({ siteId: site.id, ruleId: "r-kw", keywordId: a.id, device: "mobile", weekStart: W1 }),
        customAlertKey({ siteId: site.id, ruleId: "r-kw", keywordId: a.id, device: "desktop", weekStart: W1 }),
        customAlertKey({ siteId: site.id, ruleId: "r-tag", keywordId: a.id, device: "mobile", weekStart: W1 }),
      ].sort(),
    );
    expect(r.candidates.every((c) => c.kind === "custom" && c.ruleId)).toBe(true);
    expect(r.candidates.find((c) => c.ruleId === "r-tag")?.title).toContain("Blog");
  });

  it("alerte personnalisée ouverte : gardée tant que la règle active tient, sinon résolue", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "kw");
    await check(site.id, a.id, "2026-10-05", 5);
    await check(site.id, a.id, W0, 9);
    await check(site.id, a.id, W1, 9);
    const open: OpenAlertRef = { dedupKey: customAlertKey({ siteId: site.id, ruleId: "r1", keywordId: a.id, device: "mobile", weekStart: W0 }), kind: "custom", subject: "kw", detail: { before: 5, after: 9 }, ruleId: "r1" };
    const s = settings({ positionDrop: false, leaveTop10: false, competitorAhead: false, weeklyDigest: false });
    const kept = await ev.evaluateRankAlerts(input(site, { settings: s, openAlerts: [open], rules: [rule(site.id, { id: "r1", keywordId: a.id, condition: "drop", threshold: 4 })] }));
    expect(kept.keepKeys).toEqual([open.dedupKey]);
    const inactive = await ev.evaluateRankAlerts(input(site, { settings: s, openAlerts: [open], rules: [rule(site.id, { id: "r1", keywordId: a.id, enabled: false })] }));
    expect(inactive).toEqual({ candidates: [], keepKeys: [] });
  });

  it("récapitulatif : seulement quand le relevé de la semaine courante existe", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "kw");
    const b = await keyword(site.id, "kw2");
    await check(site.id, a.id, W0, 2);
    await check(site.id, a.id, W1, 12);
    await check(site.id, b.id, W0, null);
    await check(site.id, b.id, W1, 3);
    const only = settings({ positionDrop: false, leaveTop10: false, competitorAhead: false });

    // Lundi, mercredi : le relevé du 19 existe -> récapitulatif ; lundi suivant, avant le relevé du 26 -> rien.
    const monday = await ev.evaluateRankAlerts(input(site, { settings: only, now: NOW_MONDAY }));
    const wednesday = await ev.evaluateRankAlerts(input(site, { settings: only, now: NOW_WEDNESDAY }));
    const nextMonday = await ev.evaluateRankAlerts(input(site, { settings: only, now: NOW_NEXT_MONDAY }));
    expect(kinds(monday)).toEqual(["digest"]);
    expect(wednesday).toEqual(monday);
    expect(nextMonday.candidates).toEqual([]);

    const digest = monday.candidates[0];
    expect(digest.dedupKey).toBe(digestKey({ siteId: site.id, weekStart: W1 }));
    expect(digest.severity).toBe("info");
    expect(digest.detail.items?.map((i) => i.label)).toEqual(["Gain : kw2", "Perte : kw"]);

    // Relevé du 26 arrivé en retard dans la semaine : le récapitulatif de la semaine du 26 est émis.
    await check(site.id, a.id, "2026-10-26", 11);
    await check(site.id, b.id, "2026-10-26", 3);
    const late = await ev.evaluateRankAlerts(input(site, { settings: only, now: new Date("2026-10-28T09:00:00Z") }));
    expect(late.candidates[0].dedupKey).toBe(digestKey({ siteId: site.id, weekStart: "2026-10-26" }));

    const off = await ev.evaluateRankAlerts(input(site, { settings: settings({ ...only, weeklyDigest: false }), now: NOW_MONDAY }));
    expect(off.candidates).toEqual([]);
  });

  it("salve >= 5 mots-clés en base : émet 1 alerte position_drop_batch (warning) au lieu de N position_drop, puis se résout après 2 relevés OK rétablis", async () => {
    const site = await seedSite(t);
    const onlyDrop = settings({ leaveTop10: false, competitorAhead: false, cannibalisation: false, weeklyDigest: false });
    const kws = [];
    for (let i = 1; i <= 5; i++) {
      const k = await keyword(site.id, `salve-${i}`);
      kws.push(k);
      await check(site.id, k.id, W0, i);
      await check(site.id, k.id, W1, null);
      await confirmDrop(site.id, k.id, i, null);
    }

    const r1 = await ev.evaluateRankAlerts(input(site, { settings: onlyDrop }));
    expect(r1.candidates.map((c) => c.kind)).toEqual(["position_drop_batch"]);
    const batch = r1.candidates[0]!;
    expect(batch.dedupKey).toBe(positionDropBatchKey({ siteId: site.id, device: "mobile", weekStart: W1 }));
    expect(batch.severity).toBe("warning");
    expect(batch.detail.items).toHaveLength(5);

    const openBatch: OpenAlertRef = { dedupKey: batch.dedupKey, kind: "position_drop_batch", subject: batch.subject, detail: batch.detail, ruleId: null };
    // 1er relevé OK rétabli (2026-10-26) : gardée par hystérésis.
    for (const [idx, k] of kws.entries()) await check(site.id, k.id, "2026-10-26", idx + 1);
    const r2 = await ev.evaluateRankAlerts(input(site, { settings: onlyDrop, openAlerts: [openBatch], now: NOW_NEXT_MONDAY }));
    expect(r2.keepKeys).toEqual([batch.dedupKey]);
    // 2e relevé OK consécutif rétabli (2026-11-02) : salve résorbée -> résolue.
    for (const [idx, k] of kws.entries()) await check(site.id, k.id, "2026-11-02", idx + 1);
    const r3 = await ev.evaluateRankAlerts(input(site, { settings: onlyDrop, openAlerts: [openBatch], now: new Date("2026-11-02T08:00:00Z") }));
    expect(r3.keepKeys).toEqual([]);
  });

  it("scénario complet 21/12 → 23/12 → 28/12 avec reconcileAlerts : zéro oscillation et detail.current mis à jour sans falsifier before/firstSeenAt", async () => {
    const store = await import("./store");
    const site = await seedSite(t);
    const k = await keyword(site.id, "logiciel gestion");
    const onlyDrop = settings({ leaveTop10: false, competitorAhead: false, cannibalisation: false, weeklyDigest: false });
    const dec07 = "2026-12-07";
    const dec14 = "2026-12-14";
    const dec21 = "2026-12-21";
    const dec28 = "2026-12-28";
    const t21 = new Date("2026-12-21T08:00:00Z");
    const t23 = new Date("2026-12-23T12:00:00Z");
    const t28 = new Date("2026-12-28T08:00:00Z");

    // 21/12 : chute confirmée 3 -> 40 (mobile + desktop).
    await check(site.id, k.id, dec07, 3);
    await check(site.id, k.id, dec14, 3);
    await check(site.id, k.id, dec21, 40);
    await check(site.id, k.id, dec14, 3, { device: "desktop" });
    await check(site.id, k.id, dec21, 40, { device: "desktop" });

    const runAt = async (now: Date) => {
      const openAlerts = await store.loadOpenAlerts(site.id, ev.RANK_EVAL_KINDS);
      const res = await ev.evaluateRankAlerts(input(site, { settings: onlyDrop, openAlerts, now }));
      const sum = await store.reconcileAlerts({
        siteId: site.id,
        kinds: ev.RANK_EVAL_KINDS,
        candidates: res.candidates,
        keepKeys: res.keepKeys,
        keepCurrent: res.keepCurrent,
        now,
      });
      return { res, sum };
    };

    const s1 = await runAt(t21);
    expect(s1.sum.created).toBe(1);
    const key = positionDropKey({ siteId: site.id, keywordId: k.id, device: "mobile", weekStart: dec21 });
    const created = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { dedupKey: key } });
    expect(created.firstSeenAt).toEqual(t21);

    // 23/12 : relevé à la demande dans la même semaine (21/12 réécrit en place à pos 4, OK).
    // Hystérésis : 1 seul relevé rétabli depuis 21/12 -> alerte reste OPEN, detail.current = 4, before/beforeWeek/firstSeenAt/title intacts !
    await t.db.prisma.seoRankCheck.updateMany({ where: { keywordId: k.id, weekStart: dec21 }, data: { position: 4 } });
    const s2 = await runAt(t23);
    expect(s2.sum).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const after23 = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { dedupKey: key } });
    expect(after23.status).toBe("OPEN");
    expect(after23.firstSeenAt).toEqual(t21);
    expect(after23.lastSeenAt).toEqual(t23);
    expect(after23.title).toBe(created.title);
    expect(JSON.parse(after23.detail)).toMatchObject({ before: 3, after: 40, current: 4, beforeWeek: dec14, weekStart: dec21 });

    // 28/12 : nouveau relevé OK rétabli à pos 5 (2e relevé OK consécutif >= 21/12) -> auto-résolution propre !
    await check(site.id, k.id, dec28, 5);
    await check(site.id, k.id, dec28, 5, { device: "desktop" });
    const s3 = await runAt(t28);
    expect(s3.sum.resolved).toBe(1);
    const after28 = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { dedupKey: key } });
    expect(after28).toMatchObject({ status: "RESOLVED", autoResolved: true });
  });

  it("site sans mot-clé ni relevé : rien", async () => {
    const site = await seedSite(t);
    expect(await ev.evaluateRankAlerts(input(site))).toEqual({ candidates: [], keepKeys: [] });
  });
});
