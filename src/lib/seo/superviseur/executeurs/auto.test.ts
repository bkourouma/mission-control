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
  it.each(["AUDIT", "SPEED", "POSITIONS"] as const)("%s conserve l’exécution ouverte jusqu’à la mesure", async kind => {
    const enqueueCollection = vi.fn(async () => ({ id: "job" }));
    const input = kind === "SPEED" ? rec({ title: "Mesurer la vitesse" }) : rec({ source: kind === "POSITIONS" ? "POSITIONS" : "AUDIT" });
    const { c, log } = ctx(input);
    const result = await createAutoExecutor({ enqueueCollection }).run(c);
    expect(enqueueCollection).toHaveBeenCalledWith({ siteId: "s1", kind, recommendationId: "r1", actionRunId: "a1" });
    expect(result.type).toBe("waiting");
    expect(result).toHaveProperty("keepActionRunOpen", true);
    expect(log).toHaveBeenCalled();
  });
  it("propage un refus sans annoncer de mesure obtenue", async () => {
    const enqueueCollection = vi.fn(async () => { throw new Error("Plafond atteint"); });
    await expect(createAutoExecutor({ enqueueCollection }).run(ctx(rec()).c)).rejects.toThrow("Plafond atteint");
  });
});