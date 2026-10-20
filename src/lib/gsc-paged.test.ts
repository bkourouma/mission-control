import { describe, expect, it } from "vitest";
import { createGscClient, searchAnalyticsPaged, type GscTransport } from "@/lib/gsc";

/** Faux Google : `total` lignes au plus, servies par pages (startRow / rowLimit). */
function client(total: number) {
  let calls = 0;
  const transport: GscTransport = async (_m, _u, body) => {
    calls++;
    const b = body as { startRow: number; rowLimit: number };
    const n = Math.max(0, Math.min(b.rowLimit, total - b.startRow));
    return { rows: Array.from({ length: n }, (_, i) => ({ keys: [`k${b.startRow + i}`], clicks: 1, impressions: 2, ctr: 0.5, position: 3 })) };
  };
  return { c: createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport), calls: () => calls };
}
const Q = { startDate: "2026-10-01", endDate: "2026-10-02", dimensions: ["query"] };

describe("searchAnalyticsPaged : plafond de pages", () => {
  it("lève une erreur explicite au lieu de tronquer quand la dernière page du plafond est pleine", async () => {
    const { c } = client(100);
    await expect(searchAnalyticsPaged(c, "sc-domain:exemple.com", { ...Q, pageSize: 10, maxPages: 3 })).rejects.toThrowError(/plus de lignes que la limite/);
  });

  it("n'échoue pas quand la lecture se termine exactement au plafond (dernière page incomplète)", async () => {
    const { c } = client(25);
    const rows = await searchAnalyticsPaged(c, "sc-domain:exemple.com", { ...Q, pageSize: 10, maxPages: 3 });
    expect(rows).toHaveLength(25);
  });
});
