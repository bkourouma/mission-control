import { describe, expect, it } from "vitest";
import {
  attentionAlertKey,
  attentionAlertText,
  eventAlertKey,
  oneLine,
  renderWeeklySummary,
  whatsappText,
  WEEKLY_SUMMARY_MAX_CHARS,
  type WeeklySiteDetail,
  type WeeklySummaryDetails,
} from "./notifications";
import { ATTENTION_REASON_LABELS, ATTENTION_REASONS, type AttentionReason } from "./types";

const TOKEN = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const APP = "https://app.example.com/";
const AT = new Date("2026-10-31T10:00:00.000Z");
const item = (reason: AttentionReason, over: Partial<{ title: string; prUrl: string | null }> = {}) => ({
  recommendationId: "rec1",
  siteId: "site1",
  reason,
  at: AT,
  title: "Corriger les titres",
  prUrl: "https://github.com/o/r/pull/7" as string | null,
  ...over,
});

describe("oneLine", () => {
  it("aplatit, masque puis tronque", () => {
    expect(oneLine("a\n\n  b\tc", 50)).toBe("a b c");
    expect(oneLine("x".repeat(30), 10)).toBe("xxxxxxxxx…");
    const out = oneLine(`jeton ${TOKEN} fin`, 200);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain("a1B2c3D4");
  });
});

describe("whatsappText : texte externe", () => {
  it("retire liens, adresses, courriels et mise en forme", () => {
    const out = whatsappText("[piege](https://evil.example/x) **gras** _it_ ~b~ `c` <b>h</b> #t www.evil.example mailto:a@evil.example z@evil.example", 500);
    expect(out).not.toContain("evil.example");
    expect(out).not.toContain("http");
    expect(out).not.toMatch(/[*_~`[\]<>#]/);
    expect(out).toContain("piege");
    expect(out).toContain("(adresse retirée)");
  });
  it("masque les secrets et borne", () => {
    expect(whatsappText(`k ${TOKEN}`, 100)).not.toContain("a1B2c3D4");
    expect(whatsappText("x".repeat(50), 10)).toBe("xxxxxxxxx…");
  });
});

describe("attentionAlertText : injection et première ligne", () => {
  const evil = "[piege](https://evil.example/x) **gras** http://evil.example/y";
  it("titre, motif et nom de site sont neutralisés ; les liens du code restent", () => {
    const text = attentionAlertText({ item: item("VERIFIER_REFUSED", { title: evil }), siteName: evil, verifierReason: evil, appUrl: APP });
    expect(text).not.toContain("evil.example");
    expect(text).not.toMatch(/\*\*|\[piege\]/);
    expect(text).toContain("PR : https://github.com/o/r/pull/7");
    expect(text).toContain("https://app.example.com/seo/superviseur?site=site1&etape=tout");
  });
  it("première ligne : site, raison et titre court", () => {
    const first = attentionAlertText({ item: item("CI_FAILING", { title: "Corriger les titres" }), siteName: "Alpha", verifierReason: null, appUrl: APP }).split("\n")[0];
    expect(first).toContain("Alpha");
    expect(first).toContain("« Corriger les titres »");
    const long = attentionAlertText({ item: item("CI_FAILING", { title: "t".repeat(200) }), siteName: "Alpha", verifierReason: null, appUrl: APP });
    expect(long.split("\n")[0].length).toBeLessThanOrEqual(170);
  });
});

describe("eventAlertKey", () => {
  const ev = (over = {}) => ({ id: "e1", type: "BUDGET_REACHED", siteId: "s1" as string | null, rule: "CAP_SITE_BUDGET" as string | null, createdAt: new Date("2026-10-05T10:00:00Z"), ...over });
  it("budget : un mois UTC et une portée = une clé", () => {
    expect(eventAlertKey(ev())).toBe("seo-autopilot:budget:2026-10:s1");
    expect(eventAlertKey(ev({ id: "e2", createdAt: new Date("2026-10-31T23:59:00Z") }))).toBe(eventAlertKey(ev()));
    expect(eventAlertKey(ev({ createdAt: new Date("2026-11-01T00:00:00Z") }))).not.toBe(eventAlertKey(ev()));
    expect(eventAlertKey(ev({ siteId: "s2" }))).not.toBe(eventAlertKey(ev()));
    expect(eventAlertKey(ev({ siteId: null, rule: null }))).toBe("seo-autopilot:budget:2026-10:global");
    expect(eventAlertKey(ev({ rule: "CAP_GLOBAL_BUDGET" }))).toBe("seo-autopilot:budget:2026-10:global");
  });
  it("changement de mode critique : une clé par événement", () => {
    expect(eventAlertKey(ev({ type: "AUTH_MODE_SWITCHED", id: "x" }))).toBe("seo-autopilot:event:x");
  });
});

describe("attentionAlertKey", () => {
  it("dépend de la recommandation, de la raison et de la date", () => {
    expect(attentionAlertKey(item("CI_FAILING"))).toBe("seo-autopilot:rec1:CI_FAILING:2026-10-31T10:00:00.000Z");
    expect(attentionAlertKey(item("CI_FAILING"))).toBe(attentionAlertKey(item("CI_FAILING")));
    expect(attentionAlertKey(item("CI_FAILING"))).not.toBe(attentionAlertKey(item("MERGE_CONFLICT")));
    expect(attentionAlertKey({ ...item("CI_FAILING"), at: new Date(AT.getTime() + 1000) })).not.toBe(attentionAlertKey(item("CI_FAILING")));
  });
});

describe("attentionAlertText", () => {
  it.each(ATTENTION_REASONS)("%s : première ligne autonome (site + raison), lien vers le superviseur", (reason) => {
    const text = attentionAlertText({ item: item(reason), siteName: "Alpha", verifierReason: null, appUrl: APP });
    const first = text.split("\n")[0];
    expect(first).toContain("Alpha");
    expect(first).toContain(ATTENTION_REASON_LABELS[reason]);
    expect(text).toContain("« Corriger les titres »");
    expect(text).toContain("PR : https://github.com/o/r/pull/7");
    expect(text).toContain("https://app.example.com/seo/superviseur?site=site1&etape=tout");
    expect(text).not.toContain("//seo");
  });

  it("retour arrière en échec : ton urgent", () => {
    const first = attentionAlertText({ item: item("ROLLBACK_FAILED"), siteName: "Alpha", verifierReason: null, appUrl: APP }).split("\n")[0];
    expect(first).toContain("🚨");
    expect(first).toContain("URGENT");
    expect(attentionAlertText({ item: item("CI_FAILING"), siteName: "Alpha", verifierReason: null, appUrl: APP })).not.toContain("URGENT");
  });

  it("refus du vérificateur : motif court, masqué et borné ; sans PR, pas de ligne PR", () => {
    const text = attentionAlertText({ item: item("VERIFIER_REFUSED", { prUrl: null }), siteName: "Alpha", verifierReason: `Prix inventé ${TOKEN} ${"très long ".repeat(40)}`, appUrl: APP });
    const motif = text.split("\n").find((l) => l.startsWith("Motif : "))!;
    expect(motif.length).toBeLessThanOrEqual("Motif : ".length + 120);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("PR :");
  });

  it("aucun secret dans le titre ni le nom du site", () => {
    const text = attentionAlertText({ item: item("CI_FAILING", { title: `Titre ${TOKEN}` }), siteName: `Site ${TOKEN}`, verifierReason: null, appUrl: APP });
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("a1B2c3D4");
  });
});

const detail = (i: number, over: Partial<WeeklySiteDetail> = {}): WeeklySiteDetail => ({
  siteId: `s${i}`,
  name: `Site ${i}`,
  detected: 2,
  approved: 1,
  openPrs: 0,
  merged: 1,
  live: 1,
  rolledBack: 0,
  waitingForYou: 0,
  manualActions: 0,
  ...over,
});
const summary = (n: number, over: Partial<WeeklySummaryDetails> = {}): WeeklySummaryDetails => {
  const perSite = Array.from({ length: n }, (_, i) => detail(i));
  return {
    weekKey: "2026-W44",
    from: new Date(2026, 9, 19, 8, 0).toISOString(),
    to: new Date(2026, 9, 26, 8, 0).toISOString(),
    detected: 12,
    approved: 5,
    merged: 3,
    live: 2,
    rolledBack: 1,
    waitingForYou: 2,
    manualActions: 4,
    sites: perSite.map((d) => ({ siteId: d.siteId, name: d.name, healthScore: 82, healthDelta: 3, clicksDeltaPct: -12.5, visibilityDelta: 1.5 })),
    aiSpendUsd: 4.25,
    dataForSeoSpendUsd: 0.3,
    openPrs: 2,
    aiSpendApiUsd: 2,
    aiSpendSubscriptionUsd: 2.25,
    aiSpendAutopilotUsd: 3.1,
    aiSpendAutopilotApiUsd: 1,
    aiSpendAutopilotSubscriptionUsd: 2.1,
    perSite,
    ...over,
  };
};

describe("renderWeeklySummary", () => {
  it("totaux, dépenses ventilées, évolutions signées et lien du journal", () => {
    const text = renderWeeklySummary(summary(2), APP);
    expect(text).toContain("semaine du 19/10 au 26/10");
    expect(text).toContain("Détectées 12 · approuvées 5 · PR ouvertes 2");
    expect(text).toContain("Fusionnées 3 (en ligne 2) · retours arrière 1");
    expect(text).toContain("2 à valider");
    expect(text).toContain("4 actions manuelles");
    expect(text).toMatch(/API 2,00\s\$ · abonnement 2,25\s\$ · DataForSEO 0,30\s\$/);
    expect(text).toMatch(/Dépense IA de la semaine : 4,25\s\$ au total, dont autopilote 3,10\s\$ \(API 1,00\s\$ · abonnement 2,10\s\$ à la valeur API\)/);
    expect(text).toContain("• Site 0 :");
    expect(text).toContain("santé 82 (+3)");
    expect(text).toContain("clics −12,5 %");
    expect(text).toContain("positions +1,5 pt");
    expect(text).toContain("https://app.example.com/seo/autopilote");
  });

  it("au plus 8 sites puis « … et N autres », et jamais plus de 1500 caractères", () => {
    const text = renderWeeklySummary(summary(12), APP);
    expect(text).toContain("• Site 7");
    expect(text).not.toContain("• Site 8");
    expect(text).toContain("… et 4 autres");
    expect(text.length).toBeLessThanOrEqual(WEEKLY_SUMMARY_MAX_CHARS);
  });

  it("noms de sites très longs : reste sous la limite et garde le lien final", () => {
    const s = summary(8);
    s.perSite.forEach((d, i) => (d.name = `Nom de site extrêmement long numéro ${i} ${"x".repeat(80)}`));
    const text = renderWeeklySummary(s, APP);
    expect(text.length).toBeLessThanOrEqual(WEEKLY_SUMMARY_MAX_CHARS);
    expect(text.endsWith("/seo/autopilote")).toBe(true);
  });

  it("singulier et nom masqué", () => {
    const s = summary(1, { manualActions: 1 });
    s.perSite[0].name = `Site ${TOKEN}`;
    const text = renderWeeklySummary(s, APP);
    expect(text).toContain("1 action manuelle");
    expect(text).not.toContain(TOKEN);
  });
});

describe("renderWeeklySummary : fin réelle de la période de clics", () => {
  it("période reculée (retard de Google) : la ligne cite la fin réelle de la carte", () => {
    const s = summary(1);
    s.sites[0] = { ...s.sites[0], clicksDeltaPct: 0, clicksUntil: "2026-10-23" };
    const text = renderWeeklySummary(s, APP);
    expect(text).toContain("clics 0 % (données jusqu'au 23/10)");
    const line = text.split(/\r?\n/).find((l) => l.startsWith("• Site 0")) ?? "";
    expect(line).not.toContain("—");
  });

  it("données à jour (aucun `clicksUntil`) : texte IDENTIQUE à avant", () => {
    const s = summary(2);
    expect(renderWeeklySummary(s, APP)).toContain("clics −12,5 %,");
    expect(renderWeeklySummary(s, APP)).not.toContain("données jusqu'au");
  });

  it("variation inconnue (source arrêtée) : aucune mention des clics, même avec une date", () => {
    const s = summary(1);
    s.sites[0] = { ...s.sites[0], clicksDeltaPct: null, clicksUntil: "2026-10-23" };
    expect(renderWeeklySummary(s, APP)).not.toContain("clics");
  });

  it("une date illisible n'est jamais recopiée", () => {
    const s = summary(1);
    s.sites[0] = { ...s.sites[0], clicksDeltaPct: 0, clicksUntil: "<script>" };
    const text = renderWeeklySummary(s, APP);
    expect(text).toContain("clics 0 %,");
    expect(text).not.toContain("script");
  });
});
