import { describe, expect, it } from "vitest";
import { computeAttente, waitReasonOfRecommendation, WAIT_REASON_CODES, type AttenteInput, type AttenteSiteInput } from "./attente";

const NOW = new Date("2026-11-18T10:00:00.000Z");
const d = (iso: string) => new Date(iso);

const site = (over: Partial<AttenteSiteInput> = {}): AttenteSiteInput => ({
  name: "Alpha",
  openPrs: 0,
  maxOpenPrs: 5,
  inactiveReason: null,
  siteSpendUsd: 0,
  siteBudgetUsd: 30,
  approvalsToday: 0,
  maxApprovalsPerDay: 5,
  ...over,
});

const rec = (id: string, over: Partial<AttenteInput["approved"][number]> = {}): AttenteInput["approved"][number] => ({
  id,
  siteId: "s1",
  kind: "CODE",
  approvedBy: "AUTOPILOT",
  decidedAt: d("2026-11-10T08:00:00.000Z"),
  updatedAt: d("2026-11-11T08:00:00.000Z"),
  ...over,
});

const input = (over: Partial<AttenteInput> = {}): AttenteInput => ({
  now: NOW,
  approved: [rec("r1")],
  sites: { s1: site() },
  auth: { mode: "API", subscriptionReady: false, verdict: { allowed: true } },
  skipEvents: [],
  queue: { queued: 0, running: 0, oldestQueuedAt: null },
  mergeBlockedLast24h: 0,
  prOpen: 0,
  readyToMerge: 0,
  ...over,
});

const skip = (over: Partial<AttenteInput["skipEvents"][number]> = {}): AttenteInput["skipEvents"][number] => ({
  recommendationId: "r1",
  siteId: "s1",
  rule: null,
  code: null,
  createdAt: d("2026-11-18T06:00:00.000Z"),
  ...over,
});

const reasonOf = (i: AttenteInput, r = i.approved[0]) => waitReasonOfRecommendation(r, i);

describe("waitReasonOfRecommendation : branches", () => {
  it("a. abonnement non configuré", () => {
    const i = input({ auth: { mode: "SUBSCRIPTION", subscriptionReady: false, verdict: { allowed: false, code: "SUBSCRIPTION_NOT_CONFIGURED", message: "Jeton absent." } } });
    expect(reasonOf(i)).toMatchObject({ code: "SUBSCRIPTION_NOT_CONFIGURED", detail: "Jeton absent." });
  });

  it("a. budget global atteint (verdict)", () => {
    const i = input({ auth: { mode: "API", subscriptionReady: false, verdict: { allowed: false, code: "BUDGET_REACHED", message: "Plafond atteint." } } });
    expect(reasonOf(i)).toMatchObject({ code: "AI_BUDGET_GLOBAL", detail: "Plafond atteint." });
  });

  it("a. un verdict refusé d'un autre code est ignoré", () => {
    const i = input({ auth: { mode: "API", subscriptionReady: false, verdict: { allowed: false, code: "AUTRE", message: "x" } } });
    expect(reasonOf(i).code).toBe("UNKNOWN");
  });

  it.each([
    ["KILL_SWITCH", "autopilote coupé"],
    ["SITE_DISABLED", "autopilote coupé pour ce site"],
    ["REPO_NOT_LINKED", "dépôt non relié"],
  ])("b. site inactif (%s)", (rule, label) => {
    const i = input({ sites: { s1: site({ inactiveReason: rule }) } });
    expect(reasonOf(i)).toMatchObject({ code: "SITE_INACTIVE", label });
  });

  it("c. budget du site atteint, montants formatés", () => {
    const i = input({ sites: { s1: site({ siteSpendUsd: 30, siteBudgetUsd: 30 }) } });
    const r = reasonOf(i);
    expect(r.code).toBe("AI_BUDGET_SITE");
    expect(r.label).toContain("30,00 $ sur 30,00 $");
  });

  it("c. dépense inconnue : pas de budget de site", () => {
    const i = input({ sites: { s1: site({ siteSpendUsd: null }) } });
    expect(reasonOf(i).code).toBe("UNKNOWN");
  });

  it("d. plafond de PR ouvertes (X sur Y)", () => {
    const i = input({ sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) } });
    expect(reasonOf(i)).toMatchObject({ code: "OPEN_PRS_CAP", label: "plafond de PR ouvertes atteint (5 sur 5)" });
  });

  it("d. un type non CODE n'est pas bloqué par le plafond de PR", () => {
    const i = input({ approved: [rec("r1", { kind: "WORDPRESS_DRAFT" })], sites: { s1: site({ openPrs: 9, maxOpenPrs: 5 }) } });
    expect(reasonOf(i).code).toBe("UNKNOWN");
  });

  it("e. événement DEJA_EN_COURS : exécution déjà en cours pour cette recommandation", () => {
    const r = reasonOf(input({ skipEvents: [skip({ code: "DEJA_EN_COURS" })] }));
    expect(r.code).toBe("ALREADY_RUNNING");
    expect(r.label).toBe("exécution déjà en cours pour cette recommandation");
    expect(r.detail).toContain("une fois par jour");
    expect(r.detail).not.toMatch(/dépôt/);
  });

  it("e. événement CAP_OPEN_PRS avec site connu", () => {
    const i = input({ sites: { s1: site({ openPrs: 3, maxOpenPrs: 4 }) }, skipEvents: [skip({ rule: "CAP_OPEN_PRS" })] });
    expect(reasonOf(i).label).toContain("3 sur 4");
  });

  it("e. événement CAP_OPEN_PRS sans site connu", () => {
    const i = input({ sites: {}, skipEvents: [skip({ rule: "CAP_OPEN_PRS" })] });
    expect(reasonOf(i)).toMatchObject({ code: "OPEN_PRS_CAP", label: "plafond de PR ouvertes atteint" });
  });

  it.each([
    ["CAP_SITE_BUDGET", "AI_BUDGET_SITE"],
    ["CAP_GLOBAL_BUDGET", "AI_BUDGET_GLOBAL"],
    ["CAP_APPROVALS_PER_DAY", "APPROVALS_PER_DAY_CAP"],
  ])("e. événement %s -> %s", (rule, code) => {
    expect(reasonOf(input({ skipEvents: [skip({ rule })] })).code).toBe(code);
  });

  it("e. l'événement le plus récent de la recommandation l'emporte", () => {
    const i = input({ skipEvents: [skip({ code: "DEJA_EN_COURS" }), skip({ rule: "CAP_SITE_BUDGET" })] });
    expect(reasonOf(i).code).toBe("ALREADY_RUNNING");
  });

  it("e. l'événement d'une autre recommandation est ignoré", () => {
    expect(reasonOf(input({ skipEvents: [skip({ recommendationId: "autre", code: "DEJA_EN_COURS" })] })).code).toBe("UNKNOWN");
  });

  it.each([
    ["CAP_SITE_BUDGET", "AI_BUDGET_SITE"],
    ["CAP_GLOBAL_BUDGET", "AI_BUDGET_GLOBAL"],
  ])("f. événement de site %s -> %s", (rule, code) => {
    expect(reasonOf(input({ skipEvents: [skip({ recommendationId: null, rule })] })).code).toBe(code);
  });

  it("f. un événement de site d'une autre règle ou d'un autre site est ignoré", () => {
    const i = input({ skipEvents: [skip({ recommendationId: null, rule: "CAP_OPEN_PRS" }), skip({ recommendationId: null, siteId: "s2", rule: "CAP_SITE_BUDGET" })] });
    expect(reasonOf(i).code).toBe("UNKNOWN");
  });

  it("g. raison inconnue, texte honnête", () => {
    const r = reasonOf(input());
    expect(r).toMatchObject({ code: "UNKNOWN", label: "raison non déterminée" });
    expect(r.detail).toContain("Aucun plafond atteint ni refus récent");
  });
});

describe("waitReasonOfRecommendation : priorité", () => {
  const SUB_OFF = { mode: "SUBSCRIPTION", subscriptionReady: false, verdict: { allowed: false, code: "SUBSCRIPTION_NOT_CONFIGURED", message: "m" } } as const;
  const GLOBAL_OFF = { mode: "API", subscriptionReady: false, verdict: { allowed: false, code: "BUDGET_REACHED", message: "m" } } as const;

  it("site inactif l'emporte sur abonnement non configuré", () => {
    const i = input({ auth: SUB_OFF, sites: { s1: site({ inactiveReason: "REPO_NOT_LINKED" }) } });
    expect(reasonOf(i).code).toBe("SITE_INACTIVE");
  });

  it("plafond de PR (CODE) l'emporte sur budget global atteint", () => {
    const i = input({ auth: GLOBAL_OFF, sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) } });
    expect(reasonOf(i).code).toBe("OPEN_PRS_CAP");
  });

  it("plafond de PR : un type non CODE tombe sur le budget global", () => {
    const i = input({ approved: [rec("r1", { kind: "WORDPRESS_DRAFT" })], auth: GLOBAL_OFF, sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) } });
    expect(reasonOf(i).code).toBe("AI_BUDGET_GLOBAL");
  });

  it("budget du site l'emporte sur abonnement non configuré", () => {
    const i = input({ auth: SUB_OFF, sites: { s1: site({ siteSpendUsd: 31, siteBudgetUsd: 30 }) } });
    expect(reasonOf(i).code).toBe("AI_BUDGET_SITE");
  });

  it("plafond de PR l'emporte sur budget du site", () => {
    const i = input({ sites: { s1: site({ openPrs: 5, maxOpenPrs: 5, siteSpendUsd: 31, siteBudgetUsd: 30 }) } });
    expect(reasonOf(i).code).toBe("OPEN_PRS_CAP");
  });

  it("abonnement non configuré seul : raison abonnement", () => {
    expect(reasonOf(input({ auth: SUB_OFF })).code).toBe("SUBSCRIPTION_NOT_CONFIGURED");
  });

  it("approbation à la main : jamais reprise, passe avant les plafonds", () => {
    const i = input({ approved: [rec("r1", { approvedBy: null })], auth: SUB_OFF, sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) } });
    const r = reasonOf(i);
    expect(r).toMatchObject({ code: "MANUAL_APPROVAL", label: "approuvée à la main : à relancer depuis la fiche" });
    expect(r.detail).toContain("Relancer");
  });

  it("site inactif l'emporte sur budget du site et plafond de PR", () => {
    const i = input({ sites: { s1: site({ inactiveReason: "SITE_DISABLED", siteSpendUsd: 99, openPrs: 9 }) } });
    expect(reasonOf(i).code).toBe("SITE_INACTIVE");
  });

  it("l'état réel l'emporte sur un événement", () => {
    const i = input({ sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) }, skipEvents: [skip({ code: "DEJA_EN_COURS" })] });
    expect(reasonOf(i).code).toBe("OPEN_PRS_CAP");
  });
});

describe("computeAttente", () => {
  it("exclut les tâches EXTERNAL_MANUAL du compte des approuvées en attente", () => {
    const out = computeAttente(input({ approved: [rec("r1"), rec("m1", { kind: "EXTERNAL_MANUAL" })] }));
    expect(out.approvedWaiting).toBe(1);
    expect(out.byRecommendation).not.toHaveProperty("m1");
    expect(out.sites[0].approved).toBe(1);
  });

  it("liste vide : aucune raison, entrées vides gérées", () => {
    const out = computeAttente(input({ approved: [] }));
    expect(out).toMatchObject({ approvedWaiting: 0, oldestApprovedAt: null, main: null, reasons: [], sites: [], byRecommendation: {}, generatedAt: NOW.toISOString() });
  });

  it("regroupe, trie par effectif, main = première entrée", () => {
    const i = input({
      approved: [rec("r1"), rec("r2"), rec("r3", { kind: "WORDPRESS_DRAFT" })],
      sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) },
    });
    const out = computeAttente(i);
    expect(out.approvedWaiting).toBe(3);
    expect(out.reasons.map((r) => [r.reason.code, r.count])).toEqual([
      ["OPEN_PRS_CAP", 2],
      ["UNKNOWN", 1],
    ]);
    expect(out.main).toEqual(out.reasons[0]);
    expect(out.byRecommendation.r1.code).toBe("OPEN_PRS_CAP");
    expect(out.byRecommendation.r3.code).toBe("UNKNOWN");
  });

  it("égalité d'effectif : ordre de WAIT_REASON_CODES", () => {
    const i = input({ approved: [rec("r1"), rec("r2", { kind: "WORDPRESS_DRAFT" })], sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) } });
    const codes = computeAttente(i).reasons.map((r) => r.reason.code);
    expect(codes).toEqual(["OPEN_PRS_CAP", "UNKNOWN"]);
    expect(WAIT_REASON_CODES.indexOf("OPEN_PRS_CAP")).toBeLessThan(WAIT_REASON_CODES.indexOf("UNKNOWN"));
  });

  it("deux libellés différents du même code sont deux entrées", () => {
    const i = input({
      approved: [rec("r1"), rec("r2", { siteId: "s2" })],
      sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }), s2: site({ name: "Bêta", openPrs: 6, maxOpenPrs: 6 }) },
    });
    const out = computeAttente(i);
    expect(out.reasons).toHaveLength(2);
    expect(out.reasons.every((r) => r.reason.code === "OPEN_PRS_CAP" && r.count === 1)).toBe(true);
  });

  it("plus ancien = min de (decidedAt ?? updatedAt)", () => {
    const i = input({
      approved: [
        rec("r1", { decidedAt: d("2026-11-10T08:00:00.000Z") }),
        rec("r2", { decidedAt: null, updatedAt: d("2026-11-02T08:00:00.000Z") }),
        rec("r3", { decidedAt: d("2026-11-12T08:00:00.000Z"), updatedAt: d("2026-10-01T08:00:00.000Z") }),
      ],
    });
    expect(computeAttente(i).oldestApprovedAt).toBe("2026-11-02T08:00:00.000Z");
  });

  it("plusieurs sites : un par site, trié par nombre d'approuvées, raison la plus fréquente", () => {
    const i = input({
      approved: [rec("a1", { siteId: "s2" }), rec("a2", { siteId: "s2" }), rec("a3", { siteId: "s2", kind: "WORDPRESS_DRAFT" }), rec("b1", { siteId: "s1" })],
      sites: { s1: site({ name: "Alpha" }), s2: site({ name: "Bêta", openPrs: 5, maxOpenPrs: 5 }) },
    });
    const out = computeAttente(i);
    expect(out.sites.map((s) => [s.siteId, s.siteName, s.approved, s.reason.code])).toEqual([
      ["s2", "Bêta", 3, "OPEN_PRS_CAP"],
      ["s1", "Alpha", 1, "UNKNOWN"],
    ]);
    expect(out.sites[0]).toMatchObject({ openPrs: 5, maxOpenPrs: 5 });
  });

  it("site absent de l'entrée : identifiant comme nom, compteurs null", () => {
    const out = computeAttente(input({ sites: {} }));
    expect(out.sites[0]).toMatchObject({ siteId: "s1", siteName: "s1", openPrs: null, maxOpenPrs: null });
  });

  it("auth null si illisible", () => {
    expect(computeAttente(input({ auth: null })).auth).toBeNull();
  });

  it("auth : libellé du mode, blocage et message", () => {
    const ok = computeAttente(input()).auth;
    expect(ok).toEqual({ mode: "API", modeLabel: "Clé API", subscriptionReady: false, blocked: false, message: null });
    const ko = computeAttente(
      input({ auth: { mode: "SUBSCRIPTION", subscriptionReady: true, verdict: { allowed: false, code: "BUDGET_REACHED", message: "Atteint." } } }),
    ).auth;
    expect(ko).toEqual({ mode: "SUBSCRIPTION", modeLabel: "Abonnement", subscriptionReady: true, blocked: true, message: "Atteint." });
  });

  it("file en ISO, compteurs et événements recopiés", () => {
    const out = computeAttente(
      input({
        queue: { queued: 2, running: 1, oldestQueuedAt: d("2026-11-17T00:00:00.000Z") },
        skipEvents: [skip(), skip()],
        mergeBlockedLast24h: 3,
        prOpen: 4,
        readyToMerge: 5,
      }),
    );
    expect(out.queue).toEqual({ queued: 2, running: 1, oldestQueuedAt: "2026-11-17T00:00:00.000Z" });
    expect(out).toMatchObject({ skippedLast24h: 2, mergeBlockedLast24h: 3, prOpen: 4, readyToMerge: 5 });
    expect(computeAttente(input()).queue.oldestQueuedAt).toBeNull();
  });

  it("textes visibles sans emoji ni tiret cadratin, labels courts", () => {
    const i = input({
      approved: [rec("r1")],
      sites: { s1: site({ openPrs: 5, maxOpenPrs: 5 }) },
      skipEvents: [skip({ code: "DEJA_EN_COURS" })],
    });
    const all = [...computeAttente(i).reasons.map((r) => r.reason), ...["KILL_SWITCH", "SITE_DISABLED", "REPO_NOT_LINKED"].map((x) => reasonOf(input({ sites: { s1: site({ inactiveReason: x }) } })))];
    for (const r of all) {
      expect(r.label.length).toBeLessThan(60);
      expect(`${r.label} ${r.detail}`).not.toMatch(/[—–\u{1F300}-\u{1FAFF}]/u);
    }
  });
});
