import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound } from "@/lib/http";

/** Squelettes de la réécriture (lot 0) : 404 si le site n'existe pas, sinon 501 propre avec un code lisible. Le lot 1 les remplace. */
const h = vi.hoisted(() => ({ siteExists: true }));

vi.mock("@/lib/seo/writing/route-kit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/writing/route-kit")>();
  return {
    ...actual,
    loadSite: async () => {
      if (!h.siteExists) throw notFound("Site");
      return { id: "s1" };
    },
  };
});

import { POST as rewrite } from "./route";
import { POST as rewriteQuote } from "./devis/route";

const ctx = { params: Promise.resolve({ siteId: "s1", docId: "d1" }) } as never;
const req = () => new Request("http://localhost/api/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }) as never;

beforeEach(() => {
  h.siteExists = true;
});

describe.each([
  ["devis de réécriture", rewriteQuote],
  ["réécriture", rewrite],
])("squelette : %s", (_name, handler) => {
  it("répond 501 avec un message français et le code not_implemented", async () => {
    const res = await handler(req(), ctx);
    expect(res.status).toBe(501);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.code).toBe("not_implemented");
    expect(body.error).toMatch(/réécriture/);
  });

  it("répond 404 si le site n'existe pas", async () => {
    h.siteExists = false;
    const res = await handler(req(), ctx);
    expect(res.status).toBe(404);
  });
});
