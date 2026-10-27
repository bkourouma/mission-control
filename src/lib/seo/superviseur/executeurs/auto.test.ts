import { describe, expect, it, vi } from "vitest";
import type { Recommendation } from "../types";
import { classifyAuto, createAutoExecutor } from "./auto";
import type { ExecContext, ExecSite } from "./types";

const site: ExecSite = { id: "s1", name: "Site", domain: "exemple.fr", umamiWebsiteId: null, gscProperty: null, archivedAt: null };

function rec(patch: Partial<Recommendation> = {}): Recommendation {
  return { id: "r1", siteId: "s1", source: "AUDIT", title: "Relever le site", detail: "", kind: "EXTERNAL_AUTO", ...patch } as Recommendation;
}

function ctx(r: Recommendation) {
  const log = vi.fn(async () => {});
  const c: ExecContext = { rec: r, site, actionRunId: "a1", log, now: () => new Date(0) };
  return { c, log };
}

function deps() {
  return {
    enqueueAudit: vi.fn(async (): Promise<{ ok: true } | { ok: false; message: string; code?: string }> => ({ ok: true })),
    requestSpeedMeasure: vi.fn(
      async (): Promise<{ status: "started"; planned: number } | { status: "nothing"; message: string } | { status: "refused"; code: number; message: string }> => ({
        status: "started",
        planned: 3,
      }),
    ),
  };
}

describe("classifyAuto", () => {
  it("POSITIONS : source ou mots", () => {
    expect(classifyAuto(rec({ source: "POSITIONS" }))).toBe("POSITIONS");
    expect(classifyAuto(rec({ source: "IDEA", title: "Suivre la position du site" }))).toBe("POSITIONS");
    expect(classifyAuto(rec({ source: "IDEA", detail: "Le classement a baissé" }))).toBe("POSITIONS");
  });
  it("SPEED : mots de vitesse", () => {
    for (const t of ["Améliorer la vitesse", "PageSpeed trop bas", "LCP élevé", "CLS élevé", "Core Web Vitals", "Performance mobile", "Temps de chargement"]) {
      expect(classifyAuto(rec({ source: "IDEA", title: t }))).toBe("SPEED");
    }
  });
  it("AUDIT : repli, y compris sources AUDIT et ALERT", () => {
    expect(classifyAuto(rec({ source: "AUDIT" }))).toBe("AUDIT");
    expect(classifyAuto(rec({ source: "ALERT", title: "Page cassée" }))).toBe("AUDIT");
    expect(classifyAuto(rec({ source: "SUPERVISOR", title: "Autre" }))).toBe("AUDIT");
  });
});

describe("createAutoExecutor", () => {
  it("a le type EXTERNAL_AUTO et un contrôle qui résout", async () => {
    const ex = createAutoExecutor(deps());
    expect(ex.kind).toBe("EXTERNAL_AUTO");
    await expect(ex.check(rec(), site)).resolves.toBeUndefined();
  });

  it("audit : mis en file", async () => {
    const d = deps();
    const { c } = ctx(rec());
    expect(await createAutoExecutor(d).run(c)).toEqual({ type: "done", summary: "Un audit a été mis en file : ses résultats alimenteront la boîte de réception." });
    expect(d.enqueueAudit).toHaveBeenCalledWith("s1");
    expect(d.requestSpeedMeasure).not.toHaveBeenCalled();
  });

  it("audit : déjà en cours", async () => {
    const d = deps();
    d.enqueueAudit.mockResolvedValue({ ok: false, message: "x", code: "AUDIT_ALREADY_RUNNING" });
    expect(await createAutoExecutor(d).run(ctx(rec()).c)).toEqual({ type: "done", summary: "Un audit est déjà en file ou en cours : il fera ce relevé." });
  });

  it("audit : autre refus lève une erreur", async () => {
    const d = deps();
    d.enqueueAudit.mockResolvedValue({ ok: false, message: "Rendu JavaScript impossible." });
    await expect(createAutoExecutor(d).run(ctx(rec()).c)).rejects.toThrow("Rendu JavaScript impossible.");
  });

  it("vitesse : started, nothing, 409 et autre refus", async () => {
    const d = deps();
    const c = ctx(rec({ title: "Améliorer la vitesse" })).c;
    const ex = createAutoExecutor(d);
    const out = await ex.run(c);
    expect(out.type).toBe("done");
    expect(out.summary).toContain("3 mesures");
    expect(d.requestSpeedMeasure).toHaveBeenCalledWith("s1");
    expect(d.enqueueAudit).not.toHaveBeenCalled();

    d.requestSpeedMeasure.mockResolvedValue({ status: "nothing", message: "Tout est déjà mesuré." });
    expect(await ex.run(c)).toEqual({ type: "done", summary: "Tout est déjà mesuré." });

    d.requestSpeedMeasure.mockResolvedValue({ status: "refused", code: 409, message: "x" });
    expect(await ex.run(c)).toEqual({ type: "done", summary: "Une mesure est déjà en cours." });

    d.requestSpeedMeasure.mockResolvedValue({ status: "refused", code: 429, message: "Limite atteinte." });
    await expect(ex.run(c)).rejects.toThrow("Limite atteinte.");
  });

  it("positions : rien n'est appelé, waiting, journal renseigné", async () => {
    const d = deps();
    const { c, log } = ctx(rec({ source: "POSITIONS" }));
    const out = await createAutoExecutor(d).run(c);
    expect(d.enqueueAudit).not.toHaveBeenCalled();
    expect(d.requestSpeedMeasure).not.toHaveBeenCalled();
    expect(out.type).toBe("waiting");
    expect(out.summary).toContain("plafond DataForSEO");
    expect(log).toHaveBeenCalled();
  });
});
