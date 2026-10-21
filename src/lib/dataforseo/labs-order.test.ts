import { describe, expect, it } from "vitest";
import { envelope, makeClient, mockTransport, okTask } from "./test-helpers";

const reponse = () => envelope([okTask([{ total_count: 0, items: [] }])]);
const base = { targets: ["a.com", "b.com"], locationCode: 2384, languageCode: "fr", mode: "union" as const };

describe("labs.domainIntersection : tri (orderBy)", () => {
  it("envoie order_by quand un tri est demandé", async () => {
    const t = mockTransport(reponse);
    const { client } = makeClient(t);
    await client.labs.domainIntersection({ ...base, limit: 500, orderBy: ["keyword_data.keyword_info.search_volume,desc"] });
    expect(t.calls[0]!.body).toMatchObject([{ limit: 500, order_by: ["keyword_data.keyword_info.search_volume,desc"] }]);
  });

  it("n'envoie pas order_by quand il est absent ou vide", async () => {
    const t = mockTransport(reponse);
    const { client } = makeClient(t);
    await client.labs.domainIntersection(base);
    await client.labs.domainIntersection({ ...base, orderBy: [] });
    for (const call of t.calls) expect((call.body as Array<Record<string, unknown>>)[0]).not.toHaveProperty("order_by");
  });
});
