import { describe, expect, it } from "vitest";
import { createExternalProber } from "./crawl-external";
import type { FetchRequest, FetchResponse, GuardedFetcher } from "./crawl-types";
import { FetchGuardError } from "./fetch-guard";

// Faux récupérateur : aucune requête réseau.

function response(url: string, status: number): FetchResponse {
  return { url, status, headers: {}, body: Buffer.alloc(0), bodyBytes: 0, contentLength: null, truncated: false, elapsedMs: 1, ttfbMs: 1 };
}

function fake(handler: (req: FetchRequest) => number | Error): GuardedFetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  return {
    calls,
    async fetchOnce(req) {
      calls.push(req);
      const out = handler(req);
      if (out instanceof Error) throw out;
      return response(req.url, out);
    },
    async fetchFollow() {
      throw new Error("non utilisé : la sonde ne suit jamais les redirections");
    },
    async assertAllowed() {},
  };
}

describe("createExternalProber", () => {
  it("envoie un HEAD sans suivre de redirection, avec un délai de 8 s", async () => {
    const f = fake(() => 301);
    let paced = 0;
    const p = createExternalProber({ fetcher: f, max: 10, pace: async () => void paced++ });
    expect(await p.statusOf("https://autre.test/x?a=1#frag")).toBe(301); // code de la 1re réponse
    expect(f.calls).toEqual([{ url: "https://autre.test/x?a=1", method: "HEAD", timeoutMs: 8000 }]);
    expect(paced).toBe(1);
    expect(p.count).toBe(1);
  });

  it("garde le résultat par adresse (une seule requête, un seul décompte)", async () => {
    const f = fake(() => 200);
    const p = createExternalProber({ fetcher: f, max: 10, pace: async () => {} });
    await p.statusOf("https://autre.test/x");
    await p.statusOf("https://autre.test/x#autre-fragment");
    expect(await p.statusOf("https://autre.test/x")).toBe(200);
    expect(f.calls).toHaveLength(1);
    expect(p.count).toBe(1);
  });

  it("respecte le budget de cibles distinctes : au-delà, null sans requête", async () => {
    const f = fake(() => 200);
    const p = createExternalProber({ fetcher: f, max: 2, pace: async () => {} });
    expect(await p.statusOf("https://a.test/")).toBe(200);
    expect(await p.statusOf("https://b.test/")).toBe(200);
    expect(await p.statusOf("https://c.test/")).toBeNull();
    expect(await p.statusOf("https://a.test/")).toBe(200); // déjà connue : toujours servie
    expect(f.calls).toHaveLength(2);
    expect(p.count).toBe(2);
  });

  it("refait la demande en GET d'un octet quand HEAD est refusé (405, 501)", async () => {
    const f = fake((req) => (req.method === "HEAD" ? 405 : 200));
    let paced = 0;
    const p = createExternalProber({ fetcher: f, max: 5, pace: async () => void paced++ });
    expect(await p.statusOf("https://autre.test/y")).toBe(200);
    expect(f.calls.map((c) => c.method)).toEqual(["HEAD", "GET"]);
    expect(f.calls[1].maxBytes).toBe(1);
    expect(paced).toBe(2); // chaque requête prend son tour
    const g = fake((req) => (req.method === "HEAD" ? 501 : 404));
    const q = createExternalProber({ fetcher: g, max: 5, pace: async () => {} });
    expect(await q.statusOf("https://autre.test/z")).toBe(404);
  });

  it("renvoie null sur une erreur ou un refus de la garde, et continue", async () => {
    const f = fake((req) => (req.url.includes("prive") ? new FetchGuardError("PRIVATE_ADDRESS", "refusé") : req.url.includes("panne") ? new Error("boum") : 200));
    const p = createExternalProber({ fetcher: f, max: 5, pace: async () => {} });
    expect(await p.statusOf("http://prive.test/")).toBeNull();
    expect(await p.statusOf("http://panne.test/")).toBeNull();
    expect(await p.statusOf("http://ok.test/")).toBe(200);
    expect(p.count).toBe(3);
  });

  it("renvoie null pour une pace qui échoue, sans lever", async () => {
    const f = fake(() => 200);
    const p = createExternalProber({
      fetcher: f,
      max: 5,
      pace: async () => {
        throw new Error("horloge");
      },
    });
    expect(await p.statusOf("https://autre.test/")).toBeNull();
  });

  it("sans récupérateur, toujours null et aucune sonde comptée", async () => {
    for (const fetcher of [null, undefined]) {
      const p = createExternalProber({ fetcher, max: 5, pace: async () => {} });
      expect(await p.statusOf("https://autre.test/")).toBeNull();
      expect(p.count).toBe(0);
    }
  });

  it("ne sonde que des adresses http(s) valides", async () => {
    const f = fake(() => 200);
    const p = createExternalProber({ fetcher: f, max: 5, pace: async () => {} });
    for (const bad of ["ftp://autre.test/", "mailto:a@b.test", "javascript:alert(1)", "pas une url", ""]) {
      expect(await p.statusOf(bad)).toBeNull();
    }
    expect(f.calls).toHaveLength(0);
    expect(p.count).toBe(0);
  });

  it("un budget de zéro ne sonde rien", async () => {
    const f = fake(() => 200);
    const p = createExternalProber({ fetcher: f, max: 0, pace: async () => {} });
    expect(await p.statusOf("https://autre.test/")).toBeNull();
    expect(f.calls).toHaveLength(0);
  });
});
