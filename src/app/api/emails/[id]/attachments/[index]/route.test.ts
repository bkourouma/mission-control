import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { encryptJson } from "@/lib/crypto";

// Téléchargement d'une pièce jointe : vrai déchiffrement et vraie fabrique de connecteurs ; base et Gmail simulés (aucun réseau).
const state = vi.hoisted(() => ({ email: null as unknown, remoteError: null as Error | null, downloads: 0 }));

vi.mock("@/lib/db", () => ({ prisma: { email: { findUnique: vi.fn(async () => state.email) } } }));

vi.mock("@/lib/email/gmail", () => ({
  GmailProvider: class {
    async downloadAttachment() {
      state.downloads++;
      if (state.remoteError) throw state.remoteError;
      return Buffer.from("contenu");
    }
  },
}));

import { unusableCredentialsMessage } from "@/lib/email/credentials";
import { GET } from "./route";

function chiffreAvecAutreCle(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.alloc(32, 9), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

const emailDe = (account: Record<string, unknown>) => ({
  id: "e1",
  remoteId: "r1",
  attachments: [{ filename: "facture.pdf", mimeType: "application/pdf", size: 7, partId: "2" }],
  account: { id: "acc", provider: "GMAIL", email: "boite@exemple.test", settings: {}, syncCursor: null, unreadCount: 0, ...account },
});

const telecharger = () => GET(new Request("http://localhost/api/emails/e1/attachments/0") as never, { params: Promise.resolve({ id: "e1", index: "0" }) } as never);

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  state.remoteError = null;
  state.downloads = 0;
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
});

describe("GET /api/emails/[id]/attachments/[index]", () => {
  it("compte au secret illisible : 409 au texte fixe (pas la cause de déchiffrement), aucun serveur contacté", async () => {
    state.email = emailDe({ credentialsEnc: chiffreAvecAutreCle({ kind: "GMAIL", refreshToken: "rt" }) });
    const res = await telecharger();
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(unusableCredentialsMessage("rien n'a été téléchargé"));
    expect(body.error).not.toMatch(/Déchiffrement|Téléchargement impossible/);
    expect(state.downloads).toBe(0);
  });

  it("compte de démonstration : fichier généré comme avant", async () => {
    state.email = emailDe({ provider: "IMAP", settings: { demo: true }, credentialsEnc: "" });
    const res = await telecharger();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Pièce jointe de démonstration : facture.pdf");
  });

  it("refus du serveur distant : inchangé (502 « Téléchargement impossible »)", async () => {
    state.email = emailDe({ credentialsEnc: encryptJson({ kind: "GMAIL", refreshToken: "rt" }) });
    state.remoteError = Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" });
    const res = await telecharger();
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toMatch(/^Téléchargement impossible : Connexion refusée/);
  });

  it("cas nominal : pièce jointe servie en téléchargement", async () => {
    state.email = emailDe({ credentialsEnc: encryptJson({ kind: "GMAIL", refreshToken: "rt" }) });
    const res = await telecharger();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; /);
    expect(state.downloads).toBe(1);
  });
});
