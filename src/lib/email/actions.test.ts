import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { unusableCredentialsMessage } from "@/lib/email/credentials";
import { HttpError } from "@/lib/http";

// Aucun réseau ni base : Prisma et la fabrique de connecteurs sont simulés.
const state = vi.hoisted(() => ({
  email: null as Record<string, unknown> | null,
  providerError: null as Error | null,
  remoteError: null as Error | null,
  setRead: [] as Array<{ remoteId: string; read: boolean }>,
  updates: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    email: {
      findUnique: vi.fn(async () => state.email),
      findUniqueOrThrow: vi.fn(async () => state.email),
      update: vi.fn(async (args: unknown) => state.updates.push(args)),
    },
    account: {
      update: vi.fn(async (args: unknown) => state.updates.push(args)),
      updateMany: vi.fn(async (args: unknown) => state.updates.push(args)),
    },
  },
}));

vi.mock("@/lib/email/accounts", () => ({
  createProviderFor: () => {
    if (state.providerError) throw state.providerError;
    return {
      setRead: async (remoteId: string, read: boolean) => {
        if (state.remoteError) throw state.remoteError;
        state.setRead.push({ remoteId, read });
      },
      archive: async () => {
        if (state.remoteError) throw state.remoteError;
      },
    };
  },
}));

vi.mock("@/lib/email/queries", () => ({ accountSelect: {}, toDetail: (e: unknown) => e }));

import { patchEmail } from "@/lib/email/actions";

const baseEmail = () => ({ id: "e1", remoteId: "r1", accountId: "a1", isRead: true, isArchived: false, workflow: "NONE", account: { id: "a1" } });

async function rejet(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  return err as HttpError;
}

describe("patchEmail : identifiants illisibles vs refus du serveur mail", () => {
  beforeEach(() => {
    state.email = baseEmail();
    state.providerError = null;
    state.remoteError = null;
    state.setRead = [];
    state.updates = [];
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
  });

  let consoleError: MockInstance<typeof console.error>;
  const journal = () => consoleError.mock.calls.map((c) => c.join(" ")).join("\n");

  it("identifiants illisibles (mauvaise ENCRYPTION_KEY) : 409 au texte fixe, cause journalisée côté serveur, rien d'écrit", async () => {
    state.providerError = new Error("Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.");
    const err = await rejet(patchEmail("e1", { isRead: false }));
    expect(err.status).toBe(409);
    expect(err.message).toBe(unusableCredentialsMessage("rien n'a été modifié"));
    expect(err.message).toMatch(/^Identifiants de ce compte inutilisables ici : .*Reconnectez le compte depuis la page Comptes ; rien n'a été modifié\.$/);
    expect(err.message).not.toMatch(/Déchiffrement impossible|serveur mail a refusé/);
    expect(journal()).toMatch(/compte a1 : identifiants illisibles \(Déchiffrement impossible : mauvaise ENCRYPTION_KEY/);
    expect(state.setRead).toEqual([]);
    expect(state.updates).toEqual([]);
  });

  it("texte déchiffré non JSON : la SyntaxError (qui cite un fragment du secret) n'atteint ni le client ni le journal", async () => {
    const fragment = "mdp-tres-secret-42";
    state.providerError = (() => {
      try {
        JSON.parse(fragment);
      } catch (e) {
        return e as Error;
      }
      return new Error("JSON.parse aurait dû échouer");
    })();
    expect(state.providerError.message).toContain(fragment); // prémisse : le message brut cite bien le secret
    const err = await rejet(patchEmail("e1", { isRead: false }));
    expect(err.status).toBe(409);
    expect(err.message).toBe(unusableCredentialsMessage("rien n'a été modifié"));
    expect(journal()).toMatch(/SyntaxError \(détail masqué\)/);
    expect(journal()).not.toContain(fragment);
    expect(state.updates).toEqual([]);
  });

  it("idem pour l'archivage", async () => {
    state.providerError = new Error("Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.");
    expect((await rejet(patchEmail("e1", { archived: true }))).status).toBe(409);
    expect(state.updates).toEqual([]);
  });

  it("refus du serveur distant : reste un 502 « le serveur mail a refusé »", async () => {
    state.remoteError = Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" });
    const err = await rejet(patchEmail("e1", { isRead: false }));
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/^Le serveur mail a refusé l'action : Connexion refusée/);
    expect(state.updates).toEqual([]);
  });

  it("statut de traitement (local) : aucun connecteur construit, fonctionne même avec des identifiants illisibles", async () => {
    state.providerError = new Error("Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.");
    await patchEmail("e1", { workflow: "NEEDS_ACTION" });
    expect(state.updates).toEqual([{ where: { id: "e1" }, data: { workflow: "NEEDS_ACTION" } }]);
  });

  it("cas nominal : le serveur distant d'abord, puis la base et le compteur", async () => {
    await patchEmail("e1", { isRead: false });
    expect(state.setRead).toEqual([{ remoteId: "r1", read: false }]);
    expect(state.updates).toHaveLength(2);
  });
});
