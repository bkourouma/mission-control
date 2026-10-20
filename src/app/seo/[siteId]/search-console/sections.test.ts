import { renderToStaticMarkup } from "react-dom/server";
import { notFound } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResolvedPeriod } from "@/lib/seo/types";

const reads = vi.hoisted(() => ({ dimension: vi.fn(), ctr: vi.fn(), movers: vi.fn() }));
vi.mock("@/lib/seo/gsc-queries", () => ({ getGscDimension: reads.dimension, getGscCtrByPosition: reads.ctr, getGscMovers: reads.movers }));

import { CtrSection, DimensionSection, MoversSection } from "./sections";

const period = { previous: null } as unknown as ResolvedPeriod;

afterEach(() => {
  vi.restoreAllMocks();
  Object.values(reads).forEach((m) => m.mockReset());
});

describe("sections de la page Search Console : une frontière d'erreur par section", () => {
  it("une lecture qui échoue donne un encart accessible, sans fuite du message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reads.ctr.mockRejectedValue(new Error("SELECT secret FROM table"));
    reads.movers.mockRejectedValue(new TypeError("boom"));
    reads.dimension.mockRejectedValue(new Error("boom"));

    for (const node of [
      await CtrSection({ siteId: "s", period }),
      await MoversSection({ siteId: "s", period }),
      await DimensionSection({ siteId: "s", period, onglet: "requetes" as never }),
    ]) {
      const html = renderToStaticMarkup(node as never);
      expect(html).toContain('role="alert"');
      expect(html).toContain("Impossible de charger cette section");
      expect(html).toContain("Rechargez la page");
      expect(html).not.toContain("secret");
    }
    expect(log).toHaveBeenCalledTimes(3);
    expect(log.mock.calls.map((c) => String(c[0])).join("\n")).not.toContain("SELECT");
  });

  it("les erreurs de contrôle de flux de Next sont relancées", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    reads.ctr.mockImplementation(async () => notFound());
    await expect(CtrSection({ siteId: "s", period })).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK") });
  });
});
