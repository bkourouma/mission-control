import { beforeEach, describe, expect, it, vi } from "vitest";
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
  });

  it("identifiants illisibles (mauvaise ENCRYPTION_KEY) : 409 explicite, aucun serveur contacté, rien d'écrit", async () => {
    state.providerError = new Error("Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.");
    const err = await rejet(patchEmail("e1", { isRead: false }));
    expect(err.status).toBe(409);
    expect(err.message).toMatch(/^Identifiants de ce compte inutilisables ici : Déchiffrement impossible/);
    expect(err.message).toMatch(/rien n'a été modifié/);
    expect(err.message).not.toMatch(/serveur mail a refusé/);
    expect(state.setRead).toEqual([]);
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
