import { describe, expect, it } from "vitest";
import { POLICY_LIMITS } from "@/lib/seo/autopilote/types";
import { POLICY } from "./fixtures";
import {
  apiUntilEditable,
  bannerAction,
  bannerTone,
  buildPatch,
  changedFields,
  confirmationFor,
  formatDay,
  freshDraft,
  formatIsoDate,
  formatSpent,
  formatUsd,
  hasChanges,
  isValidIsoDay,
  mergeControl,
  parseIntStrict,
  parsePaths,
  parseUsd,
  policyToForm,
  rebaseDraft,
  savedDraft,
  siteInactiveLabel,
  siteMergeLabel,
  siteSettingsHref,
  validateForm,
} from "./logic";

const base = () => policyToForm(POLICY);

describe("policyToForm", () => {
  it("convertit les nombres en texte et les chemins en lignes", () => {
    const f = base();
    expect(f.maxApprovalsPerDay).toBe("5");
    expect(f.siteMonthlyBudgetUsd).toBe("30");
    expect(f.protectedPaths).toBe("src/contenu/**");
    expect(f.apiUntil).toBe("2026-11-16");
  });
  it("retire POSITIONS des origines cochées même si le serveur la renvoyait, et ne l'envoie jamais", () => {
    const withPositions = { ...POLICY, autoApproveSources: ["AUDIT", "POSITIONS"] as typeof POLICY.autoApproveSources };
    const f = policyToForm(withPositions);
    expect(f.sources).toEqual(["AUDIT"]);
    expect(hasChanges(f, f)).toBe(false);
    expect(buildPatch(f, { ...f, sources: ["AUDIT", "POSITIONS", "ALERT"] })).toMatchObject({ autoApproveSources: ["AUDIT", "ALERT"] });
  });
  it("retire CHAT des origines cochées même si le serveur la renvoyait, et ne l'envoie jamais", () => {
    const f = policyToForm({ ...POLICY, autoApproveSources: ["AUDIT", "CHAT"] as typeof POLICY.autoApproveSources });
    expect(f.sources).toEqual(["AUDIT"]);
    expect(buildPatch(f, { ...f, sources: ["AUDIT", "CHAT", "ALERT"] })).toMatchObject({ autoApproveSources: ["AUDIT", "ALERT"] });
  });
  it("retire EXTERNAL_MANUAL même si le serveur le renvoyait", () => {
    const f = policyToForm({ ...POLICY, autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] });
    expect(f.kinds).toEqual(["CODE"]);
  });
  it("date de bascule vide : valeur par défaut", () => {
    expect(policyToForm({ ...POLICY, apiUntil: "" }).apiUntil).toBe("2026-11-16");
  });
});

describe("lecture des saisies", () => {
  it("parseIntStrict", () => {
    expect(parseIntStrict(" 12 ")).toBe(12);
    expect(parseIntStrict("0")).toBe(0);
    for (const bad of ["", "1.5", "-1", "abc", "1e3", "12 3"]) expect(parseIntStrict(bad)).toBeNull();
  });
  it("parseUsd accepte la virgule et deux décimales", () => {
    expect(parseUsd("12,5")).toBe(12.5);
    expect(parseUsd("30")).toBe(30);
    expect(parseUsd("0.25")).toBe(0.25);
    for (const bad of ["", "1,234", "-3", "x", "1,2,3"]) expect(parseUsd(bad)).toBeNull();
  });
  it("parsePaths : une ligne = un motif, sans vide ni doublon", () => {
    expect(parsePaths(" a/** \r\n\n b \na/**\n")).toEqual(["a/**", "b"]);
    expect(parsePaths("")).toEqual([]);
  });
});

describe("changedFields et buildPatch", () => {
  it("aucune modification : patch vide", () => {
    expect(buildPatch(base(), base())).toEqual({});
    expect(hasChanges(base(), base())).toBe(false);
  });
  it("n'envoie que les champs modifiés", () => {
    const d = { ...base(), maxMergesPerDay: "7", monthlyBudgetUsd: "200,50" };
    expect(buildPatch(base(), d)).toEqual({ maxMergesPerDay: 7, monthlyBudgetUsd: 200.5 });
    expect(changedFields(base(), d).sort()).toEqual(["maxMergesPerDay", "monthlyBudgetUsd"]);
  });
  it("ignore l'ordre des listes et la mise en forme des nombres", () => {
    const d = { ...base(), sources: [...base().sources].reverse(), maxOpenPrs: "05", siteMonthlyBudgetUsd: "30,00" };
    expect(buildPatch(base(), d)).toEqual({});
  });
  it("listes : envoie la liste complète quand elle change", () => {
    const d = { ...base(), kinds: ["CODE" as const], efforts: ["SMALL" as const] };
    expect(buildPatch(base(), d)).toEqual({ autoApproveKinds: ["CODE"], autoApproveEfforts: ["SMALL"] });
  });
  it("EXTERNAL_MANUAL n'est jamais envoyé", () => {
    const d = { ...base(), kinds: ["CODE" as const, "EXTERNAL_MANUAL" as const, "EXTERNAL_AUTO" as const] };
    expect(buildPatch(base(), d)).toEqual({ autoApproveKinds: ["CODE", "EXTERNAL_AUTO"] });
    // Même sans autre changement : cocher EXTERNAL_MANUAL seul ne crée aucune modification.
    expect(buildPatch(base(), { ...base(), kinds: [...base().kinds, "EXTERNAL_MANUAL"] })).toEqual({});
  });
  it("n'envoie jamais enabled ni mergeEnabled", () => {
    const d = { ...base(), maxMergesPerDay: "1", authMode: "SUBSCRIPTION" as const, weeklyAnalysis: false, protectedPaths: "" };
    const p = buildPatch(base(), d);
    expect(p).not.toHaveProperty("enabled");
    expect(p).not.toHaveProperty("mergeEnabled");
    expect(p).toEqual({ maxMergesPerDay: 1, authMode: "SUBSCRIPTION", weeklyAnalysis: false, protectedPaths: [] });
  });
  it("chemins protégés et date", () => {
    const d = { ...base(), protectedPaths: "src/contenu/**\nsrc/offres/**\n", apiUntil: " 2026-12-01 " };
    expect(buildPatch(base(), d)).toEqual({ protectedPaths: ["src/contenu/**", "src/offres/**"], apiUntil: "2026-12-01" });
  });
  it("une saisie illisible est omise du patch mais reste une modification", () => {
    const d = { ...base(), maxOpenPrs: "abc" };
    expect(buildPatch(base(), d)).toEqual({});
    expect(hasChanges(base(), d)).toBe(true);
  });
});

describe("validateForm", () => {
  it("formulaire d'origine valide", () => {
    expect(validateForm(base())).toEqual({});
  });
  it("bornes minimales et maximales", () => {
    const e = validateForm({
      ...base(),
      maxOpenPrs: String(POLICY_LIMITS.maxOpenPrs.min - 1),
      maxApprovalsPerDay: String(POLICY_LIMITS.maxApprovalsPerDay.max + 1),
      deployTimeoutMinutes: "4",
      eventMinIntervalMinutes: "1441",
      monthlyBudgetUsd: "0",
      siteMonthlyBudgetUsd: "2001",
    });
    expect(e.maxOpenPrs).toBe("Propositions ouvertes : 1 au minimum.");
    expect(e.maxApprovalsPerDay).toBe("Approbations par jour : 50 au maximum.");
    expect(e.deployTimeoutMinutes).toContain("5 au minimum");
    expect(e.eventMinIntervalMinutes).toContain("1440 au maximum");
    expect(e.monthlyBudgetUsd).toContain("1 $ au minimum");
    expect(e.siteMonthlyBudgetUsd).toContain("2000 $ au maximum");
  });
  it("0 est permis là où la borne le permet", () => {
    expect(validateForm({ ...base(), maxMergesPerDay: "0", postDeploySettleSeconds: "0" })).toEqual({});
  });
  it("nombre illisible", () => {
    const e = validateForm({ ...base(), maxMergesPerDay: "x", subscriptionMonthlyBudgetUsd: "beaucoup" });
    expect(e.maxMergesPerDay).toContain("nombre entier");
    expect(e.subscriptionMonthlyBudgetUsd).toContain("montant");
  });
  it("date inexistante ou mal écrite", () => {
    expect(validateForm({ ...base(), apiUntil: "2026-02-30" }).apiUntil).toBeDefined();
    expect(validateForm({ ...base(), apiUntil: "16/11/2026" }).apiUntil).toBeDefined();
    expect(validateForm({ ...base(), apiUntil: "" }).apiUntil).toBeDefined();
  });
  it("chemins protégés refusés", () => {
    for (const bad of ["../secret", "/etc/passwd", "C:\\x", "a/../b"]) {
      expect(validateForm({ ...base(), protectedPaths: `ok/**\n${bad}` }).protectedPaths).toBeDefined();
    }
    expect(validateForm({ ...base(), protectedPaths: "x".repeat(201) }).protectedPaths).toBeDefined();
    expect(validateForm({ ...base(), protectedPaths: Array.from({ length: 101 }, (_, i) => `p${i}`).join("\n") }).protectedPaths).toContain("100");
  });
  it("isValidIsoDay", () => {
    expect(isValidIsoDay("2026-11-16")).toBe(true);
    expect(isValidIsoDay("2028-02-29")).toBe(true);
    expect(isValidIsoDay("2027-02-29")).toBe(false);
    expect(isValidIsoDay("2026-13-01")).toBe(false);
  });
});

describe("date de bascule", () => {
  it("modifiable seulement pour API puis abonnement", () => {
    expect(apiUntilEditable("API_THEN_SUBSCRIPTION")).toBe(true);
    expect(apiUntilEditable("API")).toBe(false);
    expect(apiUntilEditable("SUBSCRIPTION")).toBe(false);
  });
});

describe("bandeau et actions immédiates", () => {
  it("couleur et bouton selon l'état", () => {
    expect(bannerTone("ACTIVE")).toBe("ok");
    expect(bannerTone("OFF_POLICY")).toBe("danger");
    expect(bannerTone("OFF_ENV")).toBe("warning");
    expect(bannerTone("OFF_SUPERVISOR")).toBe("warning");
    expect(bannerAction("ACTIVE")).toBe("cut");
    expect(bannerAction("OFF_POLICY")).toBe("relight");
    expect(bannerAction("OFF_ENV")).toBeNull();
    expect(bannerAction("OFF_SUPERVISOR")).toBeNull();
  });
  it("chaque action n'envoie que son champ", () => {
    expect(confirmationFor("cut").patch).toEqual({ enabled: false });
    expect(confirmationFor("relight").patch).toEqual({ enabled: true });
    expect(confirmationFor("suspendMerge").patch).toEqual({ mergeEnabled: false });
    expect(confirmationFor("resumeMerge").patch).toEqual({ mergeEnabled: true });
  });
  it("la coupure explique ce qui s'arrête et ce qui continue", () => {
    const c = confirmationFor("cut");
    expect(c.destructive).toBe(true);
    expect(c.stops.join(" ")).toMatch(/approbation/);
    expect(c.stops.join(" ")).toMatch(/vérification/);
    expect(c.stops.join(" ")).toMatch(/fusion/);
    expect(c.stops.join(" ")).toMatch(/rapport/);
    expect(c.stops.join(" ")).toMatch(/événement \(relevé, audit, alerte importante\)/);
    expect(c.stops.join(" ")).toMatch(/analyse hebdomadaire planifiée/);
    expect(c.continues.join(" ")).toMatch(/surveillance et le retour arrière/);
  });
  it("chaque confirmation dit si l'action est réversible", () => {
    for (const a of ["cut", "relight", "suspendMerge", "resumeMerge"] as const) expect(confirmationFor(a).reversibility).toMatch(/^Réversible/);
  });
  it("aucun jargon dans les textes de confirmation", () => {
    for (const a of ["cut", "relight", "suspendMerge", "resumeMerge"] as const) {
      const c = confirmationFor(a);
      expect([c.title, c.intro, ...c.stops, ...c.continues, c.reversibility, c.confirmLabel].join(" ")).not.toMatch(/merge|token|jeton|pull request/i);
    }
  });
});

describe("mergeControl", () => {
  it("fusions actives : suspendre", () => {
    expect(mergeControl({ mergeEnabled: true }, "ACTIVE")).toEqual({ action: "suspendMerge", note: null });
  });
  it("suspendues par vos réglages : reprendre", () => {
    expect(mergeControl({ mergeEnabled: false }, "OFF_POLICY")).toEqual({ action: "resumeMerge", note: null });
  });
  it("suspendues et autre blocage : reprendre avec une précision", () => {
    const c = mergeControl({ mergeEnabled: false }, "OFF_GENERAL");
    expect(c.action).toBe("resumeMerge");
    expect(c.note).toContain("resteront à l'arrêt");
  });
  it("bloquées par le serveur alors que le réglage est actif : aucun bouton", () => {
    for (const s of ["OFF_ENV", "NO_TOKEN", "OFF_GENERAL"] as const) {
      const c = mergeControl({ mergeEnabled: true }, s);
      expect(c.action).toBeNull();
      expect(c.note).toBeNull();
    }
  });
});

describe("sites", () => {
  const site = { active: true, inactiveReason: null, repoLinked: true, mergeActive: true, mergeInactiveReason: null, paused: false };
  it("actif : pas de raison", () => {
    expect(siteInactiveLabel(site)).toBeNull();
    expect(siteMergeLabel(site, "ACTIVE")).toBe("Fusions actives");
  });
  it("raisons d'inactivité en français court", () => {
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: "REPO_NOT_LINKED" })).toBe("aucun dépôt relié");
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: "KILL_SWITCH" })).toBe("autopilote coupé");
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: "SITE_DISABLED" })).toBe("coupé pour ce site");
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: "CAP_SITE_BUDGET" })).toBe("Budget IA du mois atteint pour ce site");
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: null, repoLinked: false })).toBe("aucun dépôt relié");
    expect(siteInactiveLabel({ ...site, active: false, inactiveReason: "INCONNU" })).toBe("raison inconnue");
  });
  it("fusions à l'arrêt", () => {
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true }, "ACTIVE")).toBe("Fusions à l'arrêt : fusions suspendues pour ce site");
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: "MERGE_DISABLED", paused: false }, "ACTIVE")).toBe("Fusions à l'arrêt : fusions coupées");
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: null, paused: true }, "ACTIVE")).toContain("suspendues");
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: null, paused: false }, "ACTIVE")).toBe("Fusions à l'arrêt");
  });
  it("jamais « Fusions actives » si l'état global des fusions n'est pas actif", () => {
    const ok = { mergeActive: true, mergeInactiveReason: null, paused: false };
    expect(siteMergeLabel(ok, "OFF_GENERAL")).toBe("Fusions à l'arrêt : autopilote éteint");
    expect(siteMergeLabel(ok, "OFF_POLICY")).toBe("Fusions à l'arrêt : fusions suspendues par vos réglages");
    expect(siteMergeLabel(ok, "OFF_ENV")).toBe("Fusions à l'arrêt : interdites par le serveur");
    expect(siteMergeLabel(ok, "NO_TOKEN")).toBe("Fusions à l'arrêt : autorisation de mise en ligne absente");
    for (const m of ["OFF_GENERAL", "OFF_POLICY", "OFF_ENV", "NO_TOKEN"] as const) expect(siteMergeLabel(ok, m)).not.toContain("Fusions actives");
  });
  it("autopilote éteint (état général) : fusions à l'arrêt même si le site semble actif", () => {
    const ok = { mergeActive: true, mergeInactiveReason: null, paused: false };
    for (const s of ["OFF_ENV", "OFF_SUPERVISOR"] as const) expect(siteMergeLabel(ok, "ACTIVE", s)).toBe("Fusions à l'arrêt : autopilote éteint");
    expect(siteMergeLabel(ok, "ACTIVE", "OFF_POLICY")).toBe("Fusions à l'arrêt : autopilote coupé");
  });
  it("raison de site sans terme technique", () => {
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: "MERGE_TOKEN_MISSING", paused: false }, "ACTIVE")).toBe("Fusions à l'arrêt : autorisation de mise en ligne absente");
    expect(siteMergeLabel({ mergeActive: false, mergeInactiveReason: "CAP_OPEN_PRS", paused: false }, "ACTIVE")).not.toMatch(/pull request/i);
  });
  it("lien vers les réglages du site : identifiant encodé", () => {
    expect(siteSettingsHref("abc")).toBe("/seo/abc/parametres#autopilote");
    expect(siteSettingsHref("a b/c")).toBe("/seo/a%20b%2Fc/parametres#autopilote");
  });
});

describe("mise en forme", () => {
  it("formatUsd", () => {
    expect(formatUsd(30)).toBe("30 $");
    expect(formatUsd(12.5)).toBe("12,50 $");
    expect(formatUsd(1234.5)).toBe("1 234,50 $");
    expect(formatUsd(0)).toBe("0 $");
  });
  it("formatSpent", () => {
    expect(formatSpent(null)).toBe("non mesurable pour l'instant");
    expect(formatSpent(4.2)).toBe("4,20 $");
  });
  it("dates", () => {
    expect(formatDay("2026-11-16")).toBe("16 novembre 2026");
    expect(formatDay("2026-02-01")).toBe("1 février 2026");
    expect(formatDay("n'importe quoi")).toBe("n'importe quoi");
    expect(formatIsoDate("2026-11-16T10:00:00.000Z")).toBe("16 novembre 2026");
    expect(formatIsoDate(null)).toBeNull();
    expect(formatIsoDate("pas une date")).toBeNull();
  });
});

describe("brouillon et relecture du serveur", () => {
  const avec = (over: Partial<ReturnType<typeof base>>) => ({ ...base(), ...over });
  it("rien en cours de saisie : les valeurs relues sont reprises, sans mention", () => {
    const relu = avec({ maxOpenPrs: "9" });
    expect(rebaseDraft(freshDraft(base()), relu)).toEqual(freshDraft(relu));
  });
  it("saisie en cours : elle est conservée, le changement est signalé, et seul le champ saisi est envoyé", () => {
    const saisie = { ...freshDraft(base()), draft: avec({ maxApprovalsPerDay: "7" }) };
    const form = rebaseDraft(saisie, avec({ maxOpenPrs: "9" }));
    expect(form.draft.maxApprovalsPerDay).toBe("7");
    expect(form.serverChanged).toBe(true);
    // La valeur changée sur le serveur n'est pas écrasée par l'ancienne.
    expect(buildPatch(form.base, form.draft)).toEqual({ maxApprovalsPerDay: 7 });
  });
  it("saisie en cours et relecture identique : aucune mention", () => {
    expect(rebaseDraft({ ...freshDraft(base()), draft: avec({ maxOpenPrs: "2" }) }, base()).serverChanged).toBe(false);
  });
  it("enregistrement : la saisie repart des valeurs enregistrées et garde ce qui a été tapé pendant l'envoi", () => {
    const envoye = avec({ maxOpenPrs: "9" });
    const form = { ...freshDraft(base()), draft: envoye, serverChanged: true };
    expect(savedDraft(form, envoye, envoye)).toMatchObject({ base: envoye, draft: envoye, serverChanged: false });
    const suite = savedDraft({ ...form, draft: { ...envoye, maxMergesPerDay: "1" } }, envoye, envoye);
    expect(buildPatch(suite.base, suite.draft)).toEqual({ maxMergesPerDay: 1 });
  });
});
