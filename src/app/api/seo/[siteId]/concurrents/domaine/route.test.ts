import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { envelope, makeClient, mockTransport, okTask } from "@/lib/dataforseo/test-helpers";
import { createMemoryLabsCache, type LabsDeps, type LabsSite } from "@/lib/seo/competitors-labs";

const loadLabsSite = vi.fn();
const defaultLabsDeps = vi.fn();

vi.mock("@/lib/seo/competitors-labs", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/competitors-labs")>();
  return { ...original, loadLabsSite: (...a: unknown[]) => loadLabsSite(...a), defaultLabsDeps: () => defaultLabsDeps() };
});

const recordCompetitorSnapshot = vi.fn();
vi.mock("@/lib/seo/competitors-history", () => ({ recordCompetitorSnapshot: (...a: unknown[]) => recordCompetitorSnapshot(...a) }));

import { GET, POST } from "./route";

const SITE: LabsSite = { id: "s1", domain: "site.com", locationCode: 2384, languageCode: "fr", archivedAt: null };
const ARCHIVED: LabsSite = { ...SITE, archivedAt: new Date("2026-10-01T00:00:00Z") };
const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;
const BASE = "http://localhost/api/seo/s1/concurrents/domaine";

const kd = (keyword: string, volume: number) => ({ keyword, keyword_info: { search_volume: volume }, keyword_properties: {}, search_intent_info: {} });

function setup() {
  const t = mockTransport((req) => {
    if (req.path.endsWith("domain_rank_overview/live")) return envelope([okTask([{ items: [{ metrics: { organic: { count: 10, etv: 5 } } }] }], { cost: 0.0121 })]);
    return envelope([
      okTask([{ total_count: 1, items: [{ keyword_data: kd("seo", 10), ranked_serp_element: { serp_item: { rank_group: 2, url: "https://x.com/", etv: 3 } } }] }], { cost: 0.024 }),
    ]);
  });
  const ledger = createMemorySpendLedger();
  const { client } = makeClient(t, { ledger });
  const deps: LabsDeps = { client, cache: createMemoryLabsCache(), ledger, now: () => new Date("2026-10-21T10:00:00Z") };
  loadLabsSite.mockResolvedValue(SITE);
  defaultLabsDeps.mockReturnValue(deps);
}

beforeEach(() => {
  vi.clearAllMocks();
  recordCompetitorSnapshot.mockResolvedValue(true);
});

describe("/concurrents/domaine : historique pendant un GET", () => {
  it("site actif : une lecture en cache alimente l'instantané", async () => {
    setup();
    await POST(new Request(BASE, { method: "POST", body: JSON.stringify({ domaine: "exemple.com" }) }), ctx);
    recordCompetitorSnapshot.mockClear();
    const res = await GET(new Request(`${BASE}?domaine=exemple.com`), ctx);
    expect((await res.json()).status).toBe("ready");
    expect(recordCompetitorSnapshot).toHaveBeenCalledTimes(1);
  });

  it("site archivé : lecture seule, aucun instantané n'est enregistré", async () => {
    setup();
    await POST(new Request(BASE, { method: "POST", body: JSON.stringify({ domaine: "exemple.com" }) }), ctx);
    recordCompetitorSnapshot.mockClear();
    loadLabsSite.mockResolvedValue(ARCHIVED);
    const res = await GET(new Request(`${BASE}?domaine=exemple.com`), ctx);
    expect((await res.json()).status).toBe("ready");
    expect(recordCompetitorSnapshot).not.toHaveBeenCalled();
  });
});
