import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuardedFetcher, FetchGuardError } from "./fetch-guard";

// Mode « sonde de liens externes » (allowAnyHost) : tout hôte public, mais jamais d'identifiants ni d'adresse privée.
// Serveur local 127.0.0.1 via testHooks : aucune requête vers Internet.

let server: http.Server;
let port = 0;
const seen: http.IncomingHttpHeaders[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push(req.headers);
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

describe("createGuardedFetcher en mode sonde externe", () => {
  it("lit un hôte hors du site (HEAD) sans jamais envoyer les identifiants", async () => {
    const f = createGuardedFetcher({
      domain: "exemple.test",
      userAgent: "TestBot/1.0",
      allowAnyHost: true,
      credentials: { utilisateur: "u", motDePasse: "secret" },
      testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: () => true },
    });
    const r = await f.fetchOnce({ url: `http://autre.test:${port}/x`, method: "HEAD" });
    expect(r.status).toBe(404);
    expect(seen.at(-1)?.authorization).toBeUndefined();
  });

  it("refuse toujours une adresse privée, même en mode externe", async () => {
    const f = createGuardedFetcher({ domain: "exemple.test", userAgent: "TestBot/1.0", allowAnyHost: true, testHooks: { lookup: async () => [{ address: "10.0.0.5", family: 4 }], allowPort: () => true } });
    await expect(f.fetchOnce({ url: `http://autre.test:${port}/x`, method: "HEAD" })).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(f.assertAllowed("http://127.0.0.1/")).rejects.toBeInstanceOf(FetchGuardError);
  });

  it("sans le mode externe, un hôte étranger reste refusé", async () => {
    const f = createGuardedFetcher({ domain: "exemple.test", userAgent: "TestBot/1.0", testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: () => true } });
    await expect(f.fetchOnce({ url: `http://autre.test:${port}/x`, method: "HEAD" })).rejects.toMatchObject({ code: "OUT_OF_SCOPE" });
  });
});
