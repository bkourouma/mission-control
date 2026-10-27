import { describe, expect, it, vi } from "vitest";
import type { Recommendation } from "../types";
import { createManualExecutor } from "./manuel";
import type { ExecContext, ExecSite } from "./types";

const site: ExecSite = { id: "s1", name: "Site", domain: "exemple.fr", umamiWebsiteId: null, gscProperty: null, archivedAt: null };
const rec = { id: "r1", siteId: "s1", source: "SUPERVISOR", title: "Soumettre le sitemap", detail: "", pageUrl: null, kind: "EXTERNAL_MANUAL" } as Recommendation;

function ctx(log: (l: string) => Promise<void>): ExecContext {
  return { rec, site, actionRunId: "a1", log, now: () => new Date(0) };
}

describe("createManualExecutor", () => {
  it("a le type EXTERNAL_MANUAL et un contrôle qui résout", async () => {
    const ex = createManualExecutor();
    expect(ex.kind).toBe("EXTERNAL_MANUAL");
    await expect(ex.check(rec, site)).resolves.toBeUndefined();
  });

  it("journalise le guide et renvoie waiting", async () => {
    const log = vi.fn(async () => {});
    const out = await createManualExecutor().run(ctx(log));
    expect(log.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect((log.mock.calls as unknown as string[][])[0]![0]).toMatch(/^Étape 1 sur \d+ : /);
    expect(out).toEqual({
      type: "waiting",
      summary: "Marche à suivre prête (Soumettre le sitemap dans Search Console) : faites ces étapes puis cliquez sur Marquer comme fait.",
    });
  });

  it("utilise le constructeur injecté", async () => {
    const log = vi.fn(async () => {});
    const buildGuide = vi.fn(() => ({ category: "GENERIQUE" as const, title: "Titre", steps: [{ text: "Faire" }] }));
    const out = await createManualExecutor({ buildGuide }).run(ctx(log));
    expect(buildGuide).toHaveBeenCalledWith(rec, site);
    expect(log).toHaveBeenCalledWith("Étape 1 sur 1 : Faire");
    expect(out.type).toBe("waiting");
  });
});
