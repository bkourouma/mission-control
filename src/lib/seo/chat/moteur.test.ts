import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiErrorCode } from "@/lib/seo/ai/types";
import { chatEventSchema, type ChatEvent } from "./evenements";
import { executerDecision, executerEnvoi, preparerEnvoi, verrouPris } from "./moteur";
import {
  argumentsPourApi,
  codeOutilSur,
  cumulerUsage,
  ERREURS_FLUX_IA,
  erreurFluxDepuis,
  estErreurAttendue,
  estInterruption,
  idsUniques,
  MESSAGE_ERREUR_INTERNE,
  messageAssistantApi,
} from "./moteur-logique";
import { ErreurMoteur } from "./moteur-types";
import { ErreurStoreChat } from "./store";
import { CHAT_LIMITS, type ChatConversation, type ChatToolCall } from "./types";

/** Logique pure du moteur, et garanties « ne lève jamais » sans base (client Prisma qui échoue partout). */

const JETON = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8".slice(0, 36);

describe("erreurFluxDepuis", () => {
  it("traduit chaque code d'AiError en statut HTTP et code du flux", () => {
    const attendus: Record<AiErrorCode, [number, string]> = {
      cap_reached: [402, "PLAFOND_ATTEINT"],
      not_configured: [503, "IA_NON_CONFIGUREE"],
      auth: [502, "IA_CLE_REFUSEE"],
      credit: [402, "IA_CREDIT_EPUISE"],
      rate_limited: [429, "IA_LIMITE_REQUETES"],
      timeout: [504, "IA_DELAI_DEPASSE"],
      server: [502, "ERREUR_IA"],
      network: [502, "ERREUR_IA"],
      bad_request: [502, "ERREUR_IA"],
      refused: [502, "ERREUR_IA"],
      invalid_output: [502, "ERREUR_IA"],
      aborted: [499, "INTERROMPU"],
    };
    expect(Object.keys(ERREURS_FLUX_IA).sort()).toEqual(Object.keys(attendus).sort());
    for (const [code, [status, codeFlux]] of Object.entries(attendus)) {
      expect(erreurFluxDepuis(new AiError(code as AiErrorCode, "Message sûr."))).toEqual({ error: "Message sûr.", status, code: codeFlux });
    }
  });

  it("une exception inattendue donne un message générique (aucun détail, aucun secret)", () => {
    const e = erreurFluxDepuis(new Error(`panne interne ${JETON}`));
    expect(e).toEqual({ error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" });
    expect(estErreurAttendue(new Error("x"))).toBe(false);
  });

  it("reprend le code et le statut d'une ErreurMoteur, et les erreurs connues du store", () => {
    expect(erreurFluxDepuis(new ErreurMoteur("REPONSE_EN_COURS", "Déjà en cours."))).toEqual({ error: "Déjà en cours.", status: 409, code: "REPONSE_EN_COURS" });
    expect(erreurFluxDepuis(new ErreurStoreChat("CONVERSATION_INTROUVABLE", "Absente."))).toMatchObject({ status: 404, code: "CONVERSATION_INTROUVABLE" });
    expect(erreurFluxDepuis(new ErreurStoreChat("MESSAGE_TROP_LONG", "Trop long."))).toMatchObject({ status: 400, code: "MESSAGE_INVALIDE" });
    // Code du store sans correspondance : générique.
    expect(erreurFluxDepuis(new ErreurStoreChat("PLAFOND_INVALIDE", "x"))).toMatchObject({ status: 500 });
  });

  it("masque un secret qui se serait glissé dans le message d'une AiError", () => {
    expect(erreurFluxDepuis(new AiError("server", `Détail ${JETON}`)).error).not.toContain(JETON);
  });
});

describe("estInterruption", () => {
  it("AiError aborted, AbortError, ou toute erreur avec un signal annulé", () => {
    expect(estInterruption(new AiError("aborted", "annulé"))).toBe(true);
    expect(estInterruption(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
    expect(estInterruption(new AiError("server", "x"))).toBe(false);
    const c = new AbortController();
    c.abort();
    expect(estInterruption(new Error("quelconque"), c.signal)).toBe(true);
  });
});

describe("appels d'outils", () => {
  it("rend les identifiants uniques sur tout le message (vides, doublons d'un tour à l'autre)", () => {
    const vus = new Set<string>();
    const tour1 = idsUniques([{ id: "call_1", nom: "a", arguments: "{}" }, { id: "", nom: "b", arguments: "{}" }], vus);
    const tour2 = idsUniques([{ id: "call_1", nom: "a", arguments: "{}" }, { id: "call_1", nom: "a", arguments: "{}" }], vus);
    const ids = [...tour1, ...tour2].map((a) => a.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids[0]).toBe("call_1");
    expect(ids.every((i) => i.length > 0)).toBe(true);
  });

  it("renvoie au modèle des arguments qui sont toujours un objet JSON", () => {
    expect(argumentsPourApi('{"a":1}')).toBe('{"a":1}');
    expect(argumentsPourApi("")).toBe("{}");
    expect(argumentsPourApi("{pas du json")).toBe("{}");
    expect(argumentsPourApi("[1,2]")).toBe("{}");
    expect(argumentsPourApi('"texte"')).toBe("{}");
  });

  it("construit le message assistant d'un tour d'outils (texte vide = null, raisonnement conservé)", () => {
    const m = messageAssistantApi("", [{ id: "c1", nom: "lire", arguments: "{oups" }], [{ type: "reasoning.encrypted", data: "x" }]);
    expect(m).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "lire", arguments: "{}" } }],
      reasoning_details: [{ type: "reasoning.encrypted", data: "x" }],
    });
    expect(messageAssistantApi("Texte", [], null)).not.toHaveProperty("reasoning_details");
  });

  it("code d'erreur lu en base : inconnu => ERREUR", () => {
    expect(codeOutilSur("PLAFOND")).toBe("PLAFOND");
    expect(codeOutilSur("N_IMPORTE_QUOI")).toBe("ERREUR");
    expect(codeOutilSur(null)).toBe("ERREUR");
  });

  it("cumule l'usage en ignorant les valeurs invalides", () => {
    let u = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    u = cumulerUsage(u, { inputTokens: 10, outputTokens: 5, costUsd: 0.01 });
    u = cumulerUsage(u, { inputTokens: Number.NaN, outputTokens: -3, costUsd: 0.02 });
    u = cumulerUsage(u, null);
    expect(u.inputTokens).toBe(10);
    expect(u.outputTokens).toBe(5);
    expect(u.costUsd).toBeCloseTo(0.03, 10);
  });
});

describe("garanties sans base", () => {
  /** Client Prisma dont toute requête échoue (base indisponible). */
  const prismaEnPanne = new Proxy(
    {},
    {
      get: () =>
        new Proxy(
          {},
          {
            get: () => async () => {
              throw new Error(`base indisponible ${JETON}`);
            },
          },
        ),
    },
  ) as unknown as PrismaClient;

  const conversation: ChatConversation = {
    id: "conv-panne",
    title: "t",
    siteId: null,
    archivedAt: null,
    lastMessageAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("executerEnvoi ne lève jamais : un seul événement error, verrou libéré, aucun secret émis", async () => {
    const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (let i = 0; i < 2; i += 1) {
        const evts: ChatEvent[] = [];
        await expect(executerEnvoi({ conversation, contenu: "Bonjour" }, (e) => evts.push(e), {}, { prisma: prismaEnPanne })).resolves.toBeUndefined();
        expect(evts).toHaveLength(1);
        expect(chatEventSchema.parse(evts[0])).toMatchObject({ type: "error", status: 500, error: MESSAGE_ERREUR_INTERNE });
        expect(JSON.stringify(evts)).not.toContain(JETON);
        // Le second passage n'obtient pas « réponse en cours » : le verrou a bien été libéré.
        expect(verrouPris(conversation.id)).toBe(false);
      }
      expect(erreurConsole).toHaveBeenCalled();
      expect(erreurConsole.mock.calls.flat().join(" ")).not.toContain(JETON);
    } finally {
      erreurConsole.mockRestore();
    }
  });

  it("executerDecision ne lève jamais, même si l'émetteur plante", async () => {
    const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const appel = { id: "a1", messageId: "m1", conversationId: "conv-panne", callId: "c1", toolName: "x", kind: "ECRITURE" } as ChatToolCall;
      const emettre = vi.fn(() => {
        throw new Error("navigateur parti");
      });
      await expect(executerDecision({ appel, decision: "CONFIRMER" }, emettre, {}, { prisma: prismaEnPanne })).resolves.toBeUndefined();
      expect(emettre).toHaveBeenCalledTimes(1);
      expect(emettre.mock.calls[0]).toEqual([expect.objectContaining({ type: "error" })]);
    } finally {
      erreurConsole.mockRestore();
    }
  });

  it("preparerEnvoi refuse le vide et le trop long AVANT toute lecture de la base", async () => {
    await expect(preparerEnvoi("c", "   \n ", { prisma: prismaEnPanne })).rejects.toMatchObject({ code: "MESSAGE_INVALIDE", status: 400 });
    await expect(preparerEnvoi("c", "x".repeat(CHAT_LIMITS.userMessageMaxChars + 1), { prisma: prismaEnPanne })).rejects.toMatchObject({
      code: "MESSAGE_INVALIDE",
      status: 400,
    });
  });
});
