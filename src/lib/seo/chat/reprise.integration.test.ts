import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MESSAGE_APPEL_INTERROMPU } from "./reprise";

/** Reprise après coupure contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");
const ilYa = (min: number) => new Date(NOW.getTime() - min * 60_000);
const deps = { maintenant: () => NOW };

let dir: string;
let db: typeof import("@/lib/db");
let reprise: typeof import("./reprise");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-reprise-"));
  const url = toUrl(join(dir, "reprise.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  reprise = await import("./reprise");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChatConversation.deleteMany();
});

async function mkMessage(status: string, creeLe: Date) {
  const c = await db.prisma.seoChatConversation.create({ data: { title: "t" } });
  return db.prisma.seoChatMessage.create({ data: { conversationId: c.id, role: "ASSISTANT", content: "", status, createdAt: creeLe } });
}
async function mkAppel(status: string, creeLe: Date, confirmeLe: Date | null = null) {
  const m = await mkMessage("TERMINE", ilYa(1000));
  return db.prisma.seoChatToolCall.create({
    data: {
      messageId: m.id,
      conversationId: m.conversationId,
      callId: "call_" + Math.random(),
      toolName: "lancer_audit",
      kind: "ECRITURE",
      status,
      createdAt: creeLe,
      confirmedAt: confirmeLe,
    },
  });
}
const relire = (id: string) => db.prisma.seoChatToolCall.findUniqueOrThrow({ where: { id } });

describe("reprendreApresCoupure", () => {
  it("ne fait rien sans rien d'orphelin", async () => {
    expect(await reprise.reprendreApresCoupure({}, deps)).toEqual({ messages: 0, appels: 0 });
  });

  it("interrompt les réponses EN_COURS trop vieilles, pas les récentes ni les terminées", async () => {
    const vieux = await mkMessage("EN_COURS", ilYa(30));
    const frais = await mkMessage("EN_COURS", ilYa(2));
    const fini = await mkMessage("TERMINE", ilYa(30));
    const bilan = await reprise.reprendreApresCoupure({}, deps);
    expect(bilan.messages).toBe(1);
    const lire = (id: string) => db.prisma.seoChatMessage.findUniqueOrThrow({ where: { id } });
    expect((await lire(vieux.id)).status).toBe("INTERROMPU");
    expect((await lire(vieux.id)).finishedAt).not.toBeNull();
    expect((await lire(frais.id)).status).toBe("EN_COURS");
    expect((await lire(fini.id)).status).toBe("TERMINE");
  });

  it("referme en ECHOUE les appels EN_COURS et CONFIRME trop vieux, avec le message d'interruption", async () => {
    const enCours = await mkAppel("EN_COURS", ilYa(30));
    const confirme = await mkAppel("CONFIRME", ilYa(600), ilYa(20));
    const bilan = await reprise.reprendreApresCoupure({}, deps);
    expect(bilan.appels).toBe(2);
    for (const id of [enCours.id, confirme.id]) {
      const l = await relire(id);
      expect(l.status).toBe("ECHOUE");
      expect(l.errorCode).toBe("ERREUR");
      expect(l.errorMessage).toBe(MESSAGE_APPEL_INTERROMPU);
      expect(l.finishedAt).not.toBeNull();
    }
  });

  it("ne touche pas aux appels frais : le serveur web les exécute peut-être", async () => {
    const enCours = await mkAppel("EN_COURS", ilYa(3));
    const confirme = await mkAppel("CONFIRME", ilYa(600), ilYa(1));
    // Confirmé il y a 2 min après des heures d'attente, puis démarré : c'est une exécution fraîche.
    const reparti = await mkAppel("EN_COURS", ilYa(600), ilYa(2));
    expect(await reprise.reprendreApresCoupure({}, deps)).toEqual({ messages: 0, appels: 0 });
    expect((await relire(enCours.id)).status).toBe("EN_COURS");
    expect((await relire(confirme.id)).status).toBe("CONFIRME");
    expect((await relire(reparti.id)).status).toBe("EN_COURS");
  });

  it("n'agit jamais sur A_CONFIRMER ni sur les statuts finaux", async () => {
    const attente = await mkAppel("A_CONFIRMER", ilYa(5000));
    const reussi = await mkAppel("REUSSI", ilYa(5000));
    expect(await reprise.reprendreApresCoupure({}, deps)).toEqual({ messages: 0, appels: 0 });
    expect((await relire(attente.id)).status).toBe("A_CONFIRMER");
    expect((await relire(reussi.id)).status).toBe("REUSSI");
  });

  it("respecte le délai fourni", async () => {
    const a = await mkAppel("EN_COURS", ilYa(5));
    expect(await reprise.reprendreApresCoupure({ plusVieuxQueMs: 60_000 }, deps)).toEqual({ messages: 0, appels: 1 });
    expect((await relire(a.id)).status).toBe("ECHOUE");
  });

  it("est idempotente", async () => {
    await mkAppel("EN_COURS", ilYa(30));
    await mkMessage("EN_COURS", ilYa(30));
    expect(await reprise.reprendreApresCoupure({}, deps)).toEqual({ messages: 1, appels: 1 });
    expect(await reprise.reprendreApresCoupure({}, deps)).toEqual({ messages: 0, appels: 0 });
  });
});
