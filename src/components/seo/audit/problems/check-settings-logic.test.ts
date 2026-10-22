import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { AUDIT_REPORT_IDS } from "@/lib/seo/audit/types";
import {
  buildPatchBody,
  checkStatusText,
  defaultSeverityText,
  disabledChecks,
  groupChecksByReport,
  isSeverityOverridden,
  MSG_PATCH_FAILED,
  MSG_SAVED,
  MSG_SAVED_RECALC,
  parsePatchResponse,
  parseSeverity,
  patchCheckSetting,
  patchCheckUrl,
  patchErrorMessage,
  patchSuccessMessage,
  type CheckView,
} from "./check-settings-logic";
import { FIXTURE_CHECKS } from "./fixtures-problems";

const base: CheckView = { id: "x", label: "X", report: "https", scope: "page", defaultSeverity: "WARNING", severity: "WARNING", enabled: true, informational: false };

describe("groupChecksByReport", () => {
  it("regroupe par rapport dans l'ordre des rapports, sans rapport vide", () => {
    const groups = groupChecksByReport(FIXTURE_CHECKS);
    expect(groups.map((g) => g.report)).toEqual(AUDIT_REPORT_IDS.filter((r) => FIXTURE_CHECKS.some((c) => c.report === r)));
    expect(groups.reduce((n, g) => n + g.checks.length, 0)).toBe(FIXTURE_CHECKS.length);
    expect(groupChecksByReport([])).toEqual([]);
    expect(groupChecksByReport([base]).map((g) => g.label)).toEqual(["HTTPS"]);
  });
});

describe("état d'un contrôle", () => {
  it("disabledChecks ignore les contrôles informatifs", () => {
    const list = [base, { ...base, id: "a", enabled: false }, { ...base, id: "b", enabled: false, informational: true }];
    expect(disabledChecks(list).map((c) => c.id)).toEqual(["a"]);
  });
  it("niveau modifié ou non, texte du niveau par défaut", () => {
    expect(isSeverityOverridden(base)).toBe(false);
    expect(isSeverityOverridden({ ...base, severity: "ERROR" })).toBe(true);
    expect(defaultSeverityText(base)).toBe("Niveau par défaut : Avertissement");
  });
  it("checkStatusText", () => {
    expect(checkStatusText(base)).toBe("Activé · Niveau : Avertissement");
    expect(checkStatusText({ ...base, severity: "ERROR" })).toBe("Activé · Niveau : Erreur (modifié)");
    expect(checkStatusText({ ...base, enabled: false })).toBe("Désactivé");
    expect(checkStatusText({ ...base, informational: true })).toBe("Informatif");
  });
  it("parseSeverity", () => {
    expect(parseSeverity("NOTICE")).toBe("NOTICE");
    expect(parseSeverity("autre")).toBeNull();
  });
});

describe("buildPatchBody", () => {
  it("activer / désactiver", () => {
    expect(buildPatchBody(base, { kind: "enabled", enabled: false })).toEqual({ enabled: false });
    expect(buildPatchBody(base, { kind: "enabled", enabled: true })).toEqual({ enabled: true });
  });
  it("changer le niveau ; le niveau par défaut rétablit (null)", () => {
    expect(buildPatchBody(base, { kind: "severity", severity: "ERROR" })).toEqual({ severity: "ERROR" });
    expect(buildPatchBody(base, { kind: "severity", severity: "WARNING" })).toEqual({ severity: null });
  });
  it("rétablir envoie severity: null", () => {
    expect(buildPatchBody(base, { kind: "reset" })).toEqual({ severity: null });
  });
});

describe("réponse et messages", () => {
  it("patchCheckUrl encode les identifiants", () => {
    expect(patchCheckUrl("s 1", "custom:a")).toBe("/api/seo/s%201/audit/checks/custom%3Aa");
  });
  it("parsePatchResponse", () => {
    expect(parsePatchResponse({ check: {}, recalculating: true })).toEqual({ recalculating: true });
    expect(parsePatchResponse({ check: {} })).toEqual({ recalculating: false });
    expect(() => parsePatchResponse(null)).toThrow();
    expect(() => parsePatchResponse([1])).toThrow();
  });
  it("messages de succès", () => {
    expect(patchSuccessMessage(true)).toBe(MSG_SAVED_RECALC);
    expect(MSG_SAVED_RECALC).toBe("Réglage enregistré : recalcul de l'audit en cours");
    expect(patchSuccessMessage(false)).toBe(MSG_SAVED);
  });
  it("patchErrorMessage : message du serveur, sinon générique", () => {
    expect(patchErrorMessage(new ApiError(400, "Ce contrôle est informatif : il n'a ni niveau ni état à régler."))).toContain("informatif");
    expect(patchErrorMessage(new ApiError(500, "  "))).toBe(MSG_PATCH_FAILED);
    expect(patchErrorMessage(new TypeError("fetch failed"))).toBe(MSG_PATCH_FAILED);
  });
});

describe("patchCheckSetting (fetch simulé)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("envoie le PATCH JSON et lit recalculating", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ check: { id: "x" }, recalculating: true }), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(patchCheckSetting("s1", "x", { severity: null })).resolves.toEqual({ recalculating: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/seo/s1/audit/checks/x");
    expect(init.method).toBe("PATCH");
    expect(init.body).toBe(JSON.stringify({ severity: null }));
  });
  it("transmet le message d'erreur du serveur", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Contrôle introuvable." }), { status: 404 })));
    await expect(patchCheckSetting("s1", "zzz", { enabled: false })).rejects.toMatchObject({ status: 404, message: "Contrôle introuvable." });
  });
});
