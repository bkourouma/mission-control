import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import { listGscPropertyOptions, listUmamiWebsiteOptions } from "@/lib/seo/sites-sources";
import type { UmamiClient } from "@/lib/umami";

// Pas de vraie base ici : on simule uniquement la recherche des sites déjà liés à Umami.
const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { site: { findMany } } }));
// L'environnement est lu une seule fois par getEnv : on le remplace pour tester GSC_CREDENTIALS / UMAMI_*.
const env = vi.hoisted(() => ({ current: {} as Record<string, string | undefined> }));
vi.mock("@/lib/env", () => ({ getEnv: () => env.current }));

const SA = "mission-control@projet.iam.gserviceaccount.com";
const KEY = "-----BEGIN PRIVATE KEY-----\nSECRET-DO-NOT-LEAK\n-----END PRIVATE KEY-----\n";
const gsc = (transport: GscTransport) => createGscClient({ clientEmail: SA, privateKey: KEY }, transport);

beforeEach(() => {
  env.current = {};
  findMany.mockReset();
  findMany.mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listGscPropertyOptions", () => {
  it("succès : sc-domain d'abord, puis ordre alphabétique, propriétés non vérifiées écartées", async () => {
    const client = gsc(async () => ({
      siteEntry: [
        { siteUrl: "https://zeta.com/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:beta.com", permissionLevel: "siteFullUser" },
        { siteUrl: "https://alpha.com/", permissionLevel: "siteRestrictedUser" },
        { siteUrl: "sc-domain:alpha.com", permissionLevel: "siteOwner" },
        { siteUrl: "https://inconnu.com/", permissionLevel: "siteUnverifiedUser" },
      ],
    }));
    const res = await listGscPropertyOptions(client);
    expect(res).toEqual({
      configured: true,
      error: null,
      properties: [
        { siteUrl: "sc-domain:alpha.com", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:beta.com", permissionLevel: "siteFullUser" },
        { siteUrl: "https://alpha.com/", permissionLevel: "siteRestrictedUser" },
        { siteUrl: "https://zeta.com/", permissionLevel: "siteOwner" },
      ],
    });
  });

  it("aucune propriété visible : liste vide sans erreur", async () => {
    expect(await listGscPropertyOptions(gsc(async () => ({})))).toEqual({ configured: true, properties: [], error: null });
  });

  it("échec Google : message français sans clé ni réponse brute, ne lève pas", async () => {
    const client = gsc(async () => {
      throw { response: { status: 403, data: { error: { message: "RAW-GOOGLE-BODY", errors: [{ reason: "forbidden" }] } } }, message: "Request failed" };
    });
    const res = await listGscPropertyOptions(client);
    expect(res.configured).toBe(true);
    expect(res.properties).toEqual([]);
    expect(res.error).toContain(SA);
    expect(res.error).not.toContain("RAW-GOOGLE-BODY");
    expect(res.error).not.toContain("SECRET");
  });

  it("non configuré (client null) : configured false", async () => {
    expect(await listGscPropertyOptions(null)).toEqual({ configured: false, properties: [], error: null });
  });

  it("clé illisible dans GSC_CREDENTIALS : erreur claire, sans recopier la clé", async () => {
    env.current = { GSC_CREDENTIALS: '{"private_key": "SECRET-DO-NOT-LEAK"' };
    const res = await listGscPropertyOptions();
    expect(res).toMatchObject({ configured: true, properties: [] });
    expect(res.error).toMatch(/GSC_CREDENTIALS est illisible/);
    expect(res.error).not.toContain("SECRET");
  });

  it("sans GSC_CREDENTIALS : non configuré", async () => {
    env.current = {};
    expect(await listGscPropertyOptions()).toEqual({ configured: false, properties: [], error: null });
  });
});

const fakeUmami = (data: { id: string; name: string; domain: string | null }[]): UmamiClient => ({
  get: (async (path: string) => {
    expect(path).toBe("/api/websites");
    return { data };
  }) as UmamiClient["get"],
});

describe("listUmamiWebsiteOptions", () => {
  it("succès : triés par nom, avec le site SEO déjà lié", async () => {
    findMany.mockResolvedValue([{ id: "site-1", umamiWebsiteId: "u-b" }]);
    const res = await listUmamiWebsiteOptions(
      fakeUmami([
        { id: "u-b", name: "Beta", domain: "beta.com" },
        { id: "u-a", name: "Alpha", domain: null },
      ]),
    );
    expect(res).toEqual({
      configured: true,
      error: null,
      websites: [
        { id: "u-a", name: "Alpha", domain: "", linkedSiteId: null },
        { id: "u-b", name: "Beta", domain: "beta.com", linkedSiteId: "site-1" },
      ],
    });
  });

  it("erreur Umami : message du HttpError, liste vide, ne lève pas", async () => {
    const client: UmamiClient = {
      get: async () => {
        throw new HttpError(502, "Umami est injoignable (http://umami.test).");
      },
    };
    expect(await listUmamiWebsiteOptions(client)).toEqual({ configured: true, websites: [], error: "Umami est injoignable (http://umami.test)." });
  });

  it("erreur inattendue : message générique en français", async () => {
    const client: UmamiClient = {
      get: async () => {
        throw new Error("boom interne");
      },
    };
    const res = await listUmamiWebsiteOptions(client);
    expect(res.error).toBe("Umami n'a pas pu être lu.");
  });

  it("sans UMAMI_* dans l'environnement : non configuré", async () => {
    expect(await listUmamiWebsiteOptions()).toEqual({ configured: false, websites: [], error: null });
  });

  it("non configuré (client null)", async () => {
    expect(await listUmamiWebsiteOptions(null)).toEqual({ configured: false, websites: [], error: null });
  });

  it("base indisponible : la liste est quand même renvoyée", async () => {
    findMany.mockRejectedValue(new Error("base fermée"));
    const res = await listUmamiWebsiteOptions(fakeUmami([{ id: "u-a", name: "Alpha", domain: "alpha.com" }]));
    expect(res.websites).toEqual([{ id: "u-a", name: "Alpha", domain: "alpha.com", linkedSiteId: null }]);
  });
});
