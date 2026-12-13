import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { creerPortIaOpenRouter } from "@/lib/seo/ai/outils-client";
import type { AiSpendEntry, AiSpendLedger } from "@/lib/seo/ai/types";
import { chatEventSchema, type ChatEvent } from "./evenements";
import type { EtatBudgetChat, PortBudget, VerdictBudget } from "./moteur-types";

/**
 * Coût d'un message du chat contre une VRAIE base SQLite temporaire, avec le VRAI port IA OpenRouter (faux `fetch` en flux SSE) et un
 * faux registre de dépenses : un appel arrêté ou coupé est facturé, le message doit afficher le coût enregistré (jamais 0 $).
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");
const MODELE = "anthropic/claude-sonnet-5.5";
const KEY = "sk-or-test-SECRET";

let dir: string;
let db: typeof import("@/lib/db");
let s: typeof import("./store");
let m: typeof import("./moteur");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-cout-arret-"));
  const url = toUrl(join(dir, "chat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  s = await import("./store");
  m = await import("./moteur");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let instant = NOW.getTime();
const maintenant = () => new Date((instant += 10));

class FauxRegistre implements AiSpendLedger {
  enregistrements: AiSpendEntry[] = [];
  async monthTotal(): Promise<number> {
    return 0;
  }
  async getCap(): Promise<number> {
    return 30;
  }
  async record(entry: AiSpendEntry): Promise<void> {
    this.enregistrements.push(entry);
  }
}

const ETAT: EtatBudgetChat = { depenseMoisUsd: 1, plafondUsd: 10, plafondAtteint: false, depenseGlobaleUsd: 2, plafondGlobalUsd: 50 };
const budget: PortBudget = {
  etat: async () => ETAT,
  verifier: async (): Promise<VerdictBudget> => ({ ok: true, raison: null, message: null, etat: ETAT }),
};

// ── Faux flux SSE ──────────────────────────────────────────────

const enc = new TextEncoder();
const paquet = (choice: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  `data: ${JSON.stringify({ id: "gen-1", model: MODELE, choices: [choice], ...extra })}\n\n`;
const texte = (t: string) => paquet({ delta: { content: t }, finish_reason: null });
const usagePaquet = (u: Record<string, unknown>) => paquet({ delta: {}, finish_reason: "stop" }, { usage: u });
const paquetErreur = `data: ${JSON.stringify({ error: { code: 500, message: "panne amont" } })}\n\n`;
const FIN = "data: [DONE]\n\n";

/** Flux qui envoie `parts`, puis reste ouvert (`suspendre`) jusqu'à l'annulation du signal. */
function sse(parts: string[], opts: { suspendre?: boolean; signal?: AbortSignal | null } = {}): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      opts.signal?.addEventListener("abort", () => controller.error(new DOMException("annulé", "AbortError")));
    },
    pull(controller) {
      if (i < parts.length) controller.enqueue(enc.encode(parts[i++]));
      else if (!opts.suspendre) controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function monter(reponse: (signal: AbortSignal | null | undefined) => Response) {
  const registre = new FauxRegistre();
  const fetchFaux = vi.fn(async (_url: string, init?: RequestInit) => reponse(init?.signal));
  const ia = creerPortIaOpenRouter({
    fetch: fetchFaux,
    env: { OPENROUTER_API_KEY: KEY },
    ledger: registre,
    now: () => NOW,
    sleep: async () => undefined,
  });
  return { registre, ia, fetchFaux };
}

async function envoyer(ia: ReturnType<typeof monter>["ia"], options: { signal?: AbortSignal; surEvenement?: (e: ChatEvent, controle: AbortController) => void; controle?: AbortController } = {}) {
  const conv = await s.creerConversation({ siteId: null }, { prisma: db.prisma, maintenant });
  // Pas de `registre` : registre d'outils par défaut.
  const deps = { prisma: db.prisma, ia, budget, maintenant, modele: () => MODELE };
  const prepare = await m.preparerEnvoi(conv.id, "Où en sont mes positions ?", deps);
  const evts: ChatEvent[] = [];
  await m.executerEnvoi(
    prepare,
    (e) => {
      chatEventSchema.parse(e);
      evts.push(e);
      options.surEvenement?.(e, options.controle!);
    },
    { signal: options.signal ?? options.controle?.signal },
    deps,
  );
  const [message] = await db.prisma.seoChatMessage.findMany({ where: { conversationId: conv.id, role: "ASSISTANT" } });
  return { evts, message: message!, fin: evts.find((e) => e.type === "done") as Extract<ChatEvent, { type: "done" }> | undefined };
}

let erreurConsole: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  await db.prisma.seoChatConversation.deleteMany();
  erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => erreurConsole.mockRestore());

describe("coût affiché = coût enregistré", () => {
  it("réponse ARRÊTÉE en plein flux : INTERROMPU, coût et jetons > 0, un seul enregistrement égal au message", async () => {
    const controle = new AbortController();
    const { registre, ia } = monter((signal) => sse([texte("Bon"), texte("jour"), texte(" à tous")], { suspendre: true, signal }));
    let deltas = 0;
    const r = await envoyer(ia, {
      controle,
      surEvenement: (e, c) => {
        if (e.type === "delta" && (deltas += 1) === 3) c.abort();
      },
    });
    expect(r.message.status).toBe("INTERROMPU");
    expect(r.message.costUsd).toBeGreaterThan(0);
    expect(r.message.inputTokens).toBeGreaterThan(0);
    expect(r.fin).toMatchObject({ status: "INTERROMPU" });
    expect(r.fin!.costUsd).toBeGreaterThan(0);
    expect(registre.enregistrements).toHaveLength(1);
    expect(registre.enregistrements[0]!.costUsd).toBe(r.message.costUsd);
    expect(registre.enregistrements[0]!.inputTokens).toBe(r.message.inputTokens);
    expect(registre.enregistrements[0]!.outputTokens).toBe(r.message.outputTokens);
    expect(r.fin!.costUsd).toBe(r.message.costUsd);
  });

  it("erreur de flux (paquet error après du texte) : ERREUR, coût > 0, un seul enregistrement", async () => {
    const { registre, ia } = monter(() => sse([texte("Début de réponse"), paquetErreur, FIN]));
    const r = await envoyer(ia);
    expect(r.message.status).toBe("ERREUR");
    expect(r.message.costUsd).toBeGreaterThan(0);
    expect(r.message.inputTokens).toBeGreaterThan(0);
    expect(registre.enregistrements).toHaveLength(1);
    expect(registre.enregistrements[0]!.costUsd).toBe(r.message.costUsd);
    expect(r.fin?.costUsd ?? r.message.costUsd).toBe(r.message.costUsd);
  });

  it("erreur AVANT l'envoi (HTTP 401) : coût 0, aucun enregistrement", async () => {
    const { registre, ia } = monter(() => new Response(JSON.stringify({ error: { message: "non" } }), { status: 401 }));
    const r = await envoyer(ia);
    expect(r.message.status).toBe("ERREUR");
    expect(r.message.costUsd).toBe(0);
    expect(r.message.inputTokens).toBe(0);
    expect(registre.enregistrements).toHaveLength(0);
  });

  it("flux terminé normalement avec paquet d'usage : coût rapporté, un seul enregistrement", async () => {
    const { registre, ia } = monter(() => sse([texte("Voici."), usagePaquet({ prompt_tokens: 321, completion_tokens: 12, cost: 0.0123 }), FIN]));
    const r = await envoyer(ia);
    expect(r.message).toMatchObject({ status: "TERMINE", inputTokens: 321, outputTokens: 12 });
    expect(r.message.costUsd).toBeCloseTo(0.0123, 10);
    expect(r.fin).toMatchObject({ status: "TERMINE", costUsd: 0.0123 });
    expect(registre.enregistrements).toHaveLength(1);
    expect(registre.enregistrements[0]).toMatchObject({ costUsd: 0.0123, costSource: "reported", usage: "chat" });
  });
});
