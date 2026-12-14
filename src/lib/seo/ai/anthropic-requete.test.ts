import { describe, expect, it } from "vitest";
import type { MessageApi, RequeteModele } from "@/lib/seo/chat/moteur-types";
import type { OutilApi } from "@/lib/seo/chat/outils/contrat";
import { blocsSysteme, construireRequeteAnthropic, convertirMessages, empreinteOutils, idOutilSur, outilsAnthropic } from "./anthropic-requete";

const outil = (nom: string): OutilApi => ({ type: "function", function: { name: nom, description: `Outil ${nom}.`, parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, strict: true } });
const appel = (id: string, nom = "lire_positions", args = "{}") => ({ id, type: "function" as const, function: { name: nom, arguments: args } });

describe("convertirMessages", () => {
  it("regroupe les résultats d'outils dans un seul message user, tool_result en tête, puis le texte suivant", () => {
    const messages: MessageApi[] = [
      { role: "user", content: "Question" },
      { role: "assistant", content: "Je regarde.", tool_calls: [appel("a"), appel("b", "lire_concurrents", '{"siteId":"s"}')] },
      { role: "tool", tool_call_id: "a", content: "R1" },
      { role: "tool", tool_call_id: "b", content: "" },
      { role: "user", content: "Et ensuite ?" },
    ];
    expect(convertirMessages(messages)).toEqual([
      { role: "user", content: [{ type: "text", text: "Question" }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Je regarde." },
          { type: "tool_use", id: "a", name: "lire_positions", input: {} },
          { type: "tool_use", id: "b", name: "lire_concurrents", input: { siteId: "s" } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "R1" },
          { type: "tool_result", tool_use_id: "b", content: "(aucun résultat)" },
          { type: "text", text: "Et ensuite ?" },
        ],
      },
    ]);
  });

  it("assistant sans texte ni appel : ignoré ; arguments illisibles : {} ; texte seul conservé", () => {
    const messages: MessageApi[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: null },
      { role: "user", content: "b" },
      { role: "assistant", content: "réponse", tool_calls: [appel("x", "lire_positions", "pas du json")] },
    ];
    expect(convertirMessages(messages)).toEqual([
      { role: "user", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] },
      { role: "assistant", content: [{ type: "text", text: "réponse" }, { type: "tool_use", id: "x", name: "lire_positions", input: {} }] },
    ]);
  });

  it("les blocs de pensée sont remis à leur rang, tels quels ; les détails d'un autre fournisseur sont ignorés", () => {
    const pensee = { type: "thinking", thinking: "", signature: "SIG" };
    const rouge = { type: "redacted_thinking", data: "CH" };
    const messages: MessageApi[] = [
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "Texte",
        tool_calls: [appel("a"), appel("b")],
        reasoning_details: [
          { type: "bloc_anthropic", apres: 0, empreinte: "E", bloc: pensee },
          { type: "bloc_anthropic", apres: 2, empreinte: "E", bloc: rouge },
          { type: "reasoning.encrypted", data: "openrouter" },
        ],
      },
      { role: "tool", tool_call_id: "a", content: "ok" },
      { role: "tool", tool_call_id: "b", content: "ok" },
    ];
    const assistant = convertirMessages(messages, { empreinteOutils: "E" })[1]!;
    expect(assistant.content.map((b) => b.type)).toEqual(["thinking", "text", "tool_use", "redacted_thinking", "tool_use"]);
    expect(assistant.content[0]).toBe(pensee);
    expect(assistant.content[3]).toBe(rouge);
  });

  it("un bloc de pensée dont le rang dépasse les éléments visibles est placé à la fin (jamais perdu)", () => {
    const pensee = { type: "thinking", thinking: "", signature: "S" };
    const [, assistant] = convertirMessages(
      [
        { role: "user", content: "q" },
        { role: "assistant", content: null, tool_calls: [appel("a")], reasoning_details: [{ type: "bloc_anthropic", apres: 9, empreinte: "E", bloc: pensee }] },
      ],
      { empreinteOutils: "E" },
    );
    expect(assistant!.content.map((b) => b.type)).toEqual(["tool_use", "thinking"]);
  });

  it("les blocs de pensée produits avec une AUTRE liste d'outils (ou sans empreinte courante) ne sont jamais renvoyés", () => {
    const messages: MessageApi[] = [
      { role: "user", content: "q" },
      { role: "assistant", content: "t", tool_calls: [appel("a")], reasoning_details: [{ type: "bloc_anthropic", apres: 0, empreinte: "ANCIENNE", bloc: { type: "thinking", thinking: "", signature: "S" } }] },
      { role: "tool", tool_call_id: "a", content: "ok" },
    ];
    expect(convertirMessages(messages, { empreinteOutils: "NOUVELLE" })[1]!.content.map((b) => b.type)).toEqual(["text", "tool_use"]);
    expect(convertirMessages(messages)[1]!.content.map((b) => b.type)).toEqual(["text", "tool_use"]);
    expect(convertirMessages(messages, { empreinteOutils: "ANCIENNE" })[1]!.content.map((b) => b.type)).toEqual(["thinking", "text", "tool_use"]);
  });

  it("identifiants d'outil rendus compatibles (^[a-zA-Z0-9_-]+$), pareillement pour tool_use et tool_result", () => {
    expect(idOutilSur("call.1:é")).toBe("call_1__");
    expect(idOutilSur("")).toBe("outil");
    const [, assistant, resultat] = convertirMessages([
      { role: "user", content: "q" },
      { role: "assistant", content: null, tool_calls: [appel("call.1")] },
      { role: "tool", tool_call_id: "call.1", content: "ok" },
    ]);
    expect(assistant!.content[0]).toMatchObject({ id: "call_1" });
    expect(resultat!.content[0]).toMatchObject({ tool_use_id: "call_1" });
  });
});

describe("blocsSysteme et outils", () => {
  it("stables en tête, point d'arrêt sur le DERNIER bloc stable seulement, dynamiques ensuite sans marque, blocs vides retirés", () => {
    expect(
      blocsSysteme([
        { texte: "dyn", stable: false },
        { texte: "s1", stable: true },
        { texte: "", stable: true },
        { texte: "s2", stable: true },
      ]),
    ).toEqual([
      { type: "text", text: "s1" },
      { type: "text", text: "s2", cache_control: { type: "ephemeral" } },
      { type: "text", text: "dyn" },
    ]);
    expect(blocsSysteme([])).toBeUndefined();
    expect(blocsSysteme([{ texte: "dyn", stable: false }])).toEqual([{ type: "text", text: "dyn" }]);
  });

  it("outils : format Anthropic, point d'arrêt sur le dernier, ordre conservé, pas de strict", () => {
    const t = outilsAnthropic([outil("a"), outil("b")]);
    expect(t.map((o) => o.name)).toEqual(["a", "b"]);
    expect(t[0]).not.toHaveProperty("cache_control");
    expect(t[1]).toHaveProperty("cache_control", { type: "ephemeral" });
    expect(JSON.stringify(t)).not.toContain("strict");
  });
});

describe("construireRequeteAnthropic", () => {
  const base: RequeteModele = { modele: "anthropic/claude-sonnet-5.5", systeme: [{ texte: "s", stable: true }], messages: [{ role: "user", content: "x" }], outils: [outil("a")], sansOutil: false };

  it("trois points d'arrêt de cache au plus (outil, système, niveau supérieur) ; max_tokens par défaut ou demandé", () => {
    const { body, maxJetons } = construireRequeteAnthropic(base, "claude-sonnet-5-5");
    expect(maxJetons).toBe(8000);
    expect((JSON.stringify(body).match(/cache_control/g) ?? []).length).toBe(3);
    expect(construireRequeteAnthropic({ ...base, maxJetonsSortie: 500 }, "claude-sonnet-5-5").body.max_tokens).toBe(500);
    expect(construireRequeteAnthropic({ ...base, maxJetonsSortie: -1 }, "claude-sonnet-5-5").body.max_tokens).toBe(8000);
  });

  it("préfixe en cache stable : deux requêtes qui ne diffèrent que par le bloc dynamique ont le même début d'outils et de blocs stables", () => {
    const a = construireRequeteAnthropic({ ...base, systeme: [{ texte: "s", stable: true }, { texte: "lundi", stable: false }] }, "claude-sonnet-5-5").body;
    const b = construireRequeteAnthropic({ ...base, systeme: [{ texte: "s", stable: true }, { texte: "mardi", stable: false }] }, "claude-sonnet-5-5").body;
    expect(JSON.stringify(a.tools)).toBe(JSON.stringify(b.tools));
    expect(JSON.stringify((a.system as unknown[])[0])).toBe(JSON.stringify((b.system as unknown[])[0]));
    expect(JSON.stringify(a.system)).not.toBe(JSON.stringify(b.system));
  });

  it("empreinte des outils : stable à l'identique, différente si un outil est ajouté ou si un schéma change ; pensée renvoyée seulement si elle correspond", () => {
    const a = construireRequeteAnthropic(base, "claude-sonnet-5-5");
    expect(construireRequeteAnthropic(base, "claude-sonnet-5-5").empreinteOutils).toBe(a.empreinteOutils);
    expect(a.empreinteOutils).toBe(empreinteOutils(outilsAnthropic(base.outils)));
    expect(construireRequeteAnthropic({ ...base, outils: [outil("a"), outil("b")] }, "claude-sonnet-5-5").empreinteOutils).not.toBe(a.empreinteOutils);
    const modifie: OutilApi = { ...outil("a"), function: { ...outil("a").function, description: "Autre description." } };
    expect(construireRequeteAnthropic({ ...base, outils: [modifie] }, "claude-sonnet-5-5").empreinteOutils).not.toBe(a.empreinteOutils);

    const historique: MessageApi[] = [
      { role: "user", content: "x" },
      { role: "assistant", content: null, tool_calls: [appel("t")], reasoning_details: [{ type: "bloc_anthropic", apres: 0, empreinte: a.empreinteOutils, bloc: { type: "thinking", thinking: "", signature: "S" } }] },
      { role: "tool", tool_call_id: "t", content: "ok" },
    ];
    expect(construireRequeteAnthropic({ ...base, messages: historique }, "claude-sonnet-5-5").blocsPenseeRenvoyes).toBe(1);
    expect(construireRequeteAnthropic({ ...base, messages: historique, outils: [outil("a"), outil("b")] }, "claude-sonnet-5-5").blocsPenseeRenvoyes).toBe(0);
    expect(construireRequeteAnthropic({ ...base, messages: historique }, "claude-sonnet-5-5", "low", { sansPensee: true }).blocsPenseeRenvoyes).toBe(0);
  });

  it("effort réglable, tool_choice none quand la limite de tours est atteinte", () => {
    expect(construireRequeteAnthropic(base, "claude-sonnet-5-5", "high").body.output_config).toEqual({ effort: "high" });
    expect(construireRequeteAnthropic({ ...base, sansOutil: true }, "claude-sonnet-5-5").body.tool_choice).toEqual({ type: "none" });
  });
});
