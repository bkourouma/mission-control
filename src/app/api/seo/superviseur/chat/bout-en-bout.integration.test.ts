import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatEventParser, type ChatEvent } from "@/lib/seo/chat/evenements";

/**
 * Pile COMPLÈTE du chat (routes, moteur, port IA OpenRouter, budget, store, base SQLite temporaire) sans moteur simulé. Seuls sont
 * simulés : `fetch` (flux au format OpenRouter) et la liste des outils (les listes réelles sont vides ou en cours d'écriture).
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const CLE = "cle-de-test";

const outilsEssai = vi.hoisted(() => ({ lectures: 0, executions: 0, entreesExecutees: [] as unknown[] }));
vi.mock("@/lib/seo/chat/outils/registre", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/chat/outils/registre")>();
  const { z } = await import("zod");
  const { definirOutil, reussite } = await import("@/lib/seo/chat/outils/contrat");
  const { creerOutilChargerOutils } = await import("@/lib/seo/chat/outils/charger-outils");
  const lire = definirOutil({
    nom: "lire_exemple",
    groupe: "noyau",
    libelle: "Lecture d'exemple",
    description: "Lit des lignes d'exemple.",
    genre: "LECTURE",
    schema: z.object({ sujet: z.string().min(1), limite: z.number().int().min(1).max(10).nullable() }),
    executer: (e) => {
      outilsEssai.lectures += 1;
      return reussite({ sujet: e.sujet, lignes: ["a", "b", "c"] }, "3 lignes lues");
    },
  });
  const ecrire = definirOutil({
    nom: "ecrire_exemple",
    groupe: "recommandations", // hors noyau : à charger par charger_outils avant de l'appeler
    libelle: "Écriture d'exemple",
    description: "Lance une action d'exemple payante : confirmation exigée.",
    genre: "ECRITURE",
    schema: z.object({ cible: z.string().min(1) }),
    confirmation: {
      mode: "SELON_ENTREES",
      decider: (e) => ({ confirmer: true, resume: `Lancer l'action sur ${e.cible}`, coutEstimeUsd: 0.25, siteId: null }),
    },
    executer: (e, ctx) => {
      outilsEssai.executions += 1;
      outilsEssai.entreesExecutees.push({ ...e, plafond: ctx.plafondConfirmeUsd });
      return reussite({ lance: e.cible }, "Action lancée", 0.2);
    },
  });
  // `charger_outils` réel (fabrique), branché sur CETTE liste.
  const liste: Array<import("@/lib/seo/chat/outils/contrat").OutilChat> = [lire, ecrire];
  liste.push(creerOutilChargerOutils({ catalogue: () => original.catalogueGroupes(liste), groupeDe: (nom) => original.groupeDe(nom, liste) }));
  return {
    ...original,
    tousLesOutils: () => liste,
    outilsExposes: () => original.outilsExposes(liste),
    trouverOutil: (nom: string) => original.trouverOutil(nom, liste),
    groupeDe: (nom: string) => original.groupeDe(nom, liste),
    catalogueGroupes: () => original.catalogueGroupes(liste),
    outilsPourApi: (_outils?: unknown, groupes?: Iterable<string>) => original.outilsPourApi(liste, groupes),
  };
});

// ── Flux au format OpenRouter ─────────────────────────────────

const enc = new TextEncoder();
const paquet = (choice: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  `data: ${JSON.stringify({ id: "gen-1", model: "anthropic/claude-sonnet-5.5", choices: [choice], ...extra })}\n\n`;
const delta = (d: Record<string, unknown>, fin: string | null = null) => paquet({ delta: d, finish_reason: fin });
const usageFinal = (cout: number, fin = "stop") => paquet({ delta: {}, finish_reason: fin }, { usage: { prompt_tokens: 120, completion_tokens: 30, cost: cout } });
const FIN = "data: [DONE]\n\n";

function flux(parts: string[]): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < parts.length) controller.enqueue(enc.encode(parts[i++]));
      else controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const reponseTexte = (fragments: string[], cout = 0.01) => flux([...fragments.map((t) => delta({ content: t })), usageFinal(cout), FIN]);
/** Appel d'outil dont les arguments arrivent en morceaux. */
const reponseOutil = (id: string, nom: string, morceaux: string[], cout = 0.01) =>
  flux([
    delta({ tool_calls: [{ index: 0, id, type: "function", function: { name: nom, arguments: "" } }] }),
    ...morceaux.map((m) => delta({ tool_calls: [{ index: 0, function: { arguments: m } }] })),
    delta({}, "tool_calls"),
    usageFinal(cout, "tool_calls"),
    FIN,
  ]);

const fauxFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const file: Array<() => Response> = [];
const enfiler = (...r: Array<() => Response>) => file.push(...r);
const corpsEnvoye = (n: number) =>
  JSON.parse(fauxFetch.mock.calls[n]![1]!.body as string) as { messages: Array<{ role: string; content?: unknown }>; tools?: Array<{ function: { name: string } }> };
const outilsEnvoyes = (n: number) => (corpsEnvoye(n).tools ?? []).map((t) => t.function.name);

// ── Montage ───────────────────────────────────────────────────

let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/seo/chat/store");
let etat: typeof import("./etat/route");
let liste: typeof import("./conversations/route");
let une: typeof import("./conversations/[id]/route");
let messages: typeof import("./conversations/[id]/messages/route");
let confirmer: typeof import("./conversations/[id]/appels/[appelId]/confirmer/route");
let refuser: typeof import("./conversations/[id]/appels/[appelId]/refuser/route");

beforeAll(async () => {
  vi.stubGlobal("fetch", fauxFetch);
  dir = mkdtempSync(join(tmpdir(), "mc-chat-e2e-"));
  const url = toUrl(join(dir, "e2e.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  store = await import("@/lib/seo/chat/store");
  etat = await import("./etat/route");
  liste = await import("./conversations/route");
  une = await import("./conversations/[id]/route");
  messages = await import("./conversations/[id]/messages/route");
  confirmer = await import("./conversations/[id]/appels/[appelId]/confirmer/route");
  refuser = await import("./conversations/[id]/appels/[appelId]/refuser/route");
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", ""); // le chat reste sur OpenRouter dans ces essais, même si le poste a une clé Anthropic
  vi.stubEnv("CHAT_FOURNISSEUR", "");
  vi.stubEnv("OPENROUTER_API_KEY", CLE);
  vi.stubEnv("SEO_CHAT_MODEL", "");
  await db.prisma.seoChatConversation.deleteMany();
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
  fauxFetch.mockReset();
  file.length = 0;
  fauxFetch.mockImplementation(async () => {
    const suivante = file.shift();
    if (!suivante) throw new Error("Aucune réponse simulée restante.");
    return suivante();
  });
  outilsEssai.lectures = 0;
  outilsEssai.executions = 0;
  outilsEssai.entreesExecutees = [];
});

afterEach(() => vi.unstubAllEnvs());

const BASE = "http://localhost/api/seo/superviseur/chat";
const ctxId = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const ctxAppel = (id: string, appelId: string) => ({ params: Promise.resolve({ id, appelId }) }) as never;
const post = (path: string, corps?: unknown) => new NextRequest(BASE + path, { method: "POST", ...(corps !== undefined ? { body: JSON.stringify(corps) } : {}) });
const nouvelleConversation = async () => (await store.creerConversation({ titre: "Essai" })).id;
const envoyer = (id: string, contenu: string) => messages.POST(post(`/conversations/${id}/messages`, { contenu }), ctxId(id));
const decider = (route: typeof confirmer | typeof refuser, id: string, appelId: string) => route.POST(post(`/conversations/${id}/appels/${appelId}/x`), ctxAppel(id, appelId));
const lireConversation = async (id: string) => (await (await une.GET(new NextRequest(`${BASE}/conversations/${id}`), ctxId(id))).json()) as {
  messages: Array<{ role: string; content: string; status: string; costUsd: number; appels: Array<{ id: string; toolName: string; kind: string; status: string; actualCostUsd: number | null; result: string | null }> }>;
};

async function evenements(res: Response): Promise<ChatEvent[]> {
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const parser = new ChatEventParser();
  const texte = await res.text();
  return [...parser.push(texte), ...parser.flush()];
}
const types = (e: ChatEvent[]) => e.map((x) => x.type);
const texteDe = (e: ChatEvent[]) => e.flatMap((x) => (x.type === "delta" ? [x.text] : [])).join("");

/** Envoie un message : le modèle charge le groupe de l'écriture, puis la propose ; renvoie l'id de l'appel en attente. */
async function proposerEcriture(id: string): Promise<{ appelId: string; evts: ChatEvent[] }> {
  enfiler(() => reponseOutil("call_g1", "charger_outils", ['{"groupes":', '["recommandations"]}']));
  enfiler(() => reponseOutil("call_w1", "ecrire_exemple", ['{"cib', 'le":"s', 'ite-1"}']));
  enfiler(() => reponseTexte(["Une confirmation vous attend."], 0.005)); // tour suivant : le modèle annonce l'attente (sans outil)
  const evts = await evenements(await envoyer(id, "Lance l'action"));
  const conf = evts.find((e) => e.type === "confirmation");
  if (!conf || conf.type !== "confirmation") throw new Error("Aucune demande de confirmation reçue.");
  return { appelId: conf.id, evts };
}

describe("message simple", () => {
  it("flux décodé : start, message_start, deltas, done ; dépense chat enregistrée", async () => {
    enfiler(() => reponseTexte(["Bon", "jour ", "à vous."], 0.0123));
    const id = await nouvelleConversation();
    const evts = await evenements(await envoyer(id, "Salut"));
    expect(types(evts)[0]).toBe("start");
    expect(types(evts)[1]).toBe("message_start");
    expect(texteDe(evts)).toBe("Bonjour à vous.");
    const fin = evts[evts.length - 1];
    expect(fin).toMatchObject({ type: "done", status: "TERMINE", awaitingConfirmation: false, inputTokens: 120, outputTokens: 30 });
    expect(types(evts).filter((t) => t === "done" || t === "error")).toHaveLength(1);

    const conv = await lireConversation(id);
    expect(conv.messages.map((m) => [m.role, m.content, m.status])).toEqual([
      ["UTILISATEUR", "Salut", "TERMINE"],
      ["ASSISTANT", "Bonjour à vous.", "TERMINE"],
    ]);
    const depenses = await db.prisma.seoAiSpend.findMany();
    expect(depenses).toHaveLength(1);
    expect(depenses[0]).toMatchObject({ usage: "chat", costUsd: 0.0123 });
    expect(fauxFetch).toHaveBeenCalledTimes(1);
    expect((fauxFetch.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBe(`Bearer ${CLE}`);

    // L'état du budget reflète la dépense.
    const e = await (await etat.GET()).json();
    expect(e).toMatchObject({ configure: true, plafondAtteint: false });
    expect(e.depenseMoisUsd).toBeCloseTo(0.0123, 6);
  });
});

describe("lecture puis réponse", () => {
  it("exécute l'outil de lecture sans confirmation, renvoie son résultat au modèle, puis répond", async () => {
    enfiler(
      () => reponseOutil("call_r1", "lire_exemple", ['{"sujet":', '"posi', 'tions","limite":null}'], 0.01),
      () => reponseTexte(["Voici ", "les 3 lignes."], 0.02),
    );
    const id = await nouvelleConversation();
    const evts = await evenements(await envoyer(id, "Lis les positions"));
    expect(types(evts).filter((t) => t !== "delta")).toEqual(["start", "message_start", "tool_start", "tool_end", "done"]);
    expect(evts.find((e) => e.type === "tool_start")).toMatchObject({ name: "lire_exemple", kind: "LECTURE" });
    expect(evts.find((e) => e.type === "tool_end")).toMatchObject({ ok: true, summary: "3 lignes lues", errorCode: null });
    expect(texteDe(evts)).toBe("Voici les 3 lignes.");
    expect(outilsEssai.lectures).toBe(1);
    expect(fauxFetch).toHaveBeenCalledTimes(2);
    // Le 2e appel au modèle contient l'appel d'outil et son résultat.
    const roles = corpsEnvoye(1).messages.map((m) => m.role);
    expect(roles).toContain("tool");
    expect(JSON.stringify(corpsEnvoye(1).messages)).toContain("call_r1");

    const conv = await lireConversation(id);
    const assistant = conv.messages.find((m) => m.role === "ASSISTANT")!;
    expect(assistant.appels).toHaveLength(1);
    expect(assistant.appels[0]).toMatchObject({ toolName: "lire_exemple", kind: "LECTURE", status: "REUSSI" });
    expect(await db.prisma.seoAiSpend.count({ where: { usage: "chat" } })).toBe(2);
  });
});

describe("écriture à confirmer", () => {
  it("attend la confirmation (done.awaitingConfirmation), n'exécute rien avant", async () => {
    const id = await nouvelleConversation();
    const { evts } = await proposerEcriture(id);
    expect(types(evts).filter((t) => t !== "delta")).toEqual(["start", "message_start", "tool_start", "tool_end", "tool_start", "confirmation", "done"]);
    expect(evts.find((e) => e.type === "tool_end")).toMatchObject({ ok: true, summary: "Groupes activés : recommandations" });
    expect(evts.find((e) => e.type === "confirmation")).toMatchObject({ name: "ecrire_exemple", summary: "Lancer l'action sur site-1", estimatedCostUsd: 0.25 });
    expect(evts[evts.length - 1]).toMatchObject({ type: "done", awaitingConfirmation: true });
    expect(outilsEssai.executions).toBe(0);
    const conv = await lireConversation(id);
    expect(conv.messages.find((m) => m.role === "ASSISTANT")!.appels.map((a) => [a.toolName, a.status])).toEqual([
      ["charger_outils", "REUSSI"],
      ["ecrire_exemple", "A_CONFIRMER"],
    ]);
    // Définitions envoyées : noyau seul au 1er appel, puis le groupe chargé (triées par nom).
    expect(outilsEnvoyes(0)).toEqual(["charger_outils", "lire_exemple"]);
    expect(outilsEnvoyes(1)).toEqual(["charger_outils", "ecrire_exemple", "lire_exemple"]);
  });

  it("écriture d'un groupe NON chargé appelée directement : refusée OUTIL_NON_CHARGE, aucune carte, rien d'exécuté ni de confirmable", async () => {
    const id = await nouvelleConversation();
    enfiler(() => reponseOutil("call_x1", "ecrire_exemple", ['{"cible":"site-1"}']));
    enfiler(() => reponseTexte(["Je dois d'abord charger cet outil."]));
    const evts = await evenements(await envoyer(id, "Lance l'action"));
    expect(types(evts).filter((t) => t !== "delta")).toEqual(["start", "message_start", "tool_start", "tool_end", "done"]);
    expect(evts.find((e) => e.type === "tool_end")).toMatchObject({ ok: false, errorCode: "OUTIL_NON_CHARGE" });
    expect(evts[evts.length - 1]).toMatchObject({ type: "done", awaitingConfirmation: false });
    expect(outilsEssai.executions).toBe(0);
    const appels = await db.prisma.seoChatToolCall.findMany({ where: { conversationId: id } });
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatchObject({ toolName: "ecrire_exemple", status: "ECHOUE", errorCode: "OUTIL_NON_CHARGE", inputsJson: "{}", estimatedCostUsd: null });
    expect((await decider(confirmer, id, appels[0]!.id)).status).toBe(409);
    expect(outilsEssai.executions).toBe(0);
    // Le refus ne charge pas le groupe : l'écriture reste absente de la requête suivante.
    expect(outilsEnvoyes(1)).not.toContain("ecrire_exemple");
    expect(JSON.stringify(corpsEnvoye(1).messages)).toContain("charger_outils");
  });

  it("confirmer : double clic simultané = un 200 et un 409 ; l'outil s'exécute UNE fois ; reprise dans un nouveau message", async () => {
    const id = await nouvelleConversation();
    const { appelId } = await proposerEcriture(id);
    enfiler(() => reponseTexte(["C'est ", "fait."], 0.01));

    const [a, b] = await Promise.all([decider(confirmer, id, appelId), decider(confirmer, id, appelId)]);
    const statuts = [a.status, b.status].sort();
    expect(statuts).toEqual([200, 409]);
    const ok = a.status === 200 ? a : b;
    const refus = a.status === 200 ? b : a;
    expect(refus.headers.get("content-type")).toContain("application/json");
    expect(await refus.json()).toMatchObject({ code: "APPEL_DEJA_TRAITE", error: expect.any(String) });

    const evts = await evenements(ok);
    expect(types(evts).filter((t) => t !== "delta")).toEqual(["start", "tool_start", "tool_end", "message_start", "done"]);
    expect(evts.find((e) => e.type === "tool_end")).toMatchObject({ ok: true });
    expect(texteDe(evts)).toBe("C'est fait.");
    expect(evts[evts.length - 1]).toMatchObject({ type: "done", awaitingConfirmation: false });
    expect(outilsEssai.executions).toBe(1);
    // L'outil a reçu les entrées ENREGISTRÉES et le plafond confirmé.
    expect(outilsEssai.entreesExecutees).toEqual([{ cible: "site-1", plafond: 0.25 }]);

    // Un nouveau clic tardif reste refusé et n'exécute rien de plus.
    const tardif = await decider(confirmer, id, appelId);
    expect(tardif.status).toBe(409);
    expect(outilsEssai.executions).toBe(1);

    const conv = await lireConversation(id);
    const assistants = conv.messages.filter((m) => m.role === "ASSISTANT");
    expect(assistants.length).toBeGreaterThanOrEqual(2); // la réponse de la proposition, puis la reprise dans un NOUVEAU message
    expect(assistants[0].appels.find((a) => a.toolName === "ecrire_exemple")).toMatchObject({ status: "REUSSI", actualCostUsd: 0.2 });
    expect(assistants[assistants.length - 1].content).toBe("C'est fait.");

    // Le message suivant voit le résultat de l'écriture dans l'historique envoyé au modèle.
    enfiler(() => reponseTexte(["Rien à ajouter."]));
    await evenements(await envoyer(id, "Merci"));
    const dernier = fauxFetch.mock.calls.length - 1;
    // (rendu en texte : journal du serveur dans le message de l'assistant, plus de `tool_calls` reconstruit depuis la base)
    const envoye = JSON.stringify(corpsEnvoye(dernier).messages);
    expect(envoye).toContain("Outil : ecrire_exemple");
    expect(envoye).toContain("lance");
    expect(envoye).not.toContain("tool_calls");
  });

  it("refuser : rien n'est exécuté, l'appel passe REFUSE, la réponse continue en flux", async () => {
    const id = await nouvelleConversation();
    const { appelId } = await proposerEcriture(id);
    enfiler(() => reponseTexte(["D'accord, ", "j'annule."]));
    const res = await decider(refuser, id, appelId);
    expect(res.status).toBe(200);
    const evts = await evenements(res);
    expect(types(evts)).toContain("done");
    expect(texteDe(evts)).toBe("D'accord, j'annule.");
    expect(outilsEssai.executions).toBe(0);
    const conv = await lireConversation(id);
    expect(conv.messages.flatMap((m) => m.appels).map((a) => [a.toolName, a.status])).toEqual([
      ["charger_outils", "REUSSI"],
      ["ecrire_exemple", "REFUSE"],
    ]);
    expect((await decider(refuser, id, appelId)).status).toBe(409);
    expect((await decider(confirmer, id, appelId)).status).toBe(409);
    expect(outilsEssai.executions).toBe(0);
  });

  it("appel inconnu 404 ; appel d'une autre conversation 404 ; confirmation expirée 410", async () => {
    const id = await nouvelleConversation();
    expect((await decider(confirmer, id, "inconnu")).status).toBe(404);
    const { appelId } = await proposerEcriture(id);
    const autre = await nouvelleConversation();
    expect((await decider(confirmer, autre, appelId)).status).toBe(404);
    await db.prisma.seoChatToolCall.update({ where: { id: appelId }, data: { createdAt: new Date(Date.now() - 48 * 3_600_000) } });
    const res = await decider(confirmer, id, appelId);
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ code: "APPEL_EXPIRE" });
    expect(outilsEssai.executions).toBe(0);
  });
});

describe("garde avant le flux", () => {
  it("plafond du chat atteint : 402 JSON, aucun appel au modèle", async () => {
    await store.ecrirePlafondChatUsd(1);
    const mois = new Date().toISOString().slice(0, 7);
    await db.prisma.seoAiSpend.create({ data: { month: mois, usage: "chat", model: "x/y", costUsd: 1, costSource: "reported" } });
    const id = await nouvelleConversation();
    const res = await envoyer(id, "Bonjour");
    expect(res.status).toBe(402);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toMatchObject({ code: "PLAFOND_ATTEINT", error: expect.any(String) });
    expect(fauxFetch).not.toHaveBeenCalled();
    expect(await db.prisma.seoChatMessage.count()).toBe(0);
    expect((await (await etat.GET()).json()).plafondAtteint).toBe(true);
  });

  it("clé absente : 503 JSON, aucun appel au modèle", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const id = await nouvelleConversation();
    const res = await envoyer(id, "Bonjour");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "IA_NON_CONFIGUREE" });
    expect(fauxFetch).not.toHaveBeenCalled();
    expect((await (await etat.GET()).json()).configure).toBe(false);
  });

  it("conversation inconnue 404, archivée 409, message vide 400", async () => {
    expect((await envoyer("inconnue", "Salut")).status).toBe(404);
    const id = await nouvelleConversation();
    expect((await envoyer(id, "   ")).status).toBe(400);
    await store.archiverConversation(id, true);
    const res = await envoyer(id, "Salut");
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "CONVERSATION_ARCHIVEE" });
    expect(fauxFetch).not.toHaveBeenCalled();
  });

  it("deux envois simultanés dans le même fil : un flux 200 et un 409 JSON REPONSE_EN_COURS AVANT tout flux, puis le fil se libère", async () => {
    const id = await nouvelleConversation();
    let ouvrir!: () => void;
    const porte = new Promise<void>((r) => {
      ouvrir = r;
    });
    fauxFetch.mockReset();
    fauxFetch.mockImplementationOnce(async () => {
      await porte; // le premier flux reste ouvert tant que le second envoi n'a pas été refusé
      return reponseTexte(["Un seul ", "flux."], 0.01);
    });
    const [a, b] = await Promise.all([envoyer(id, "Premier"), envoyer(id, "Second")]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const ok = a.status === 200 ? a : b;
    const refus = a.status === 200 ? b : a;
    expect(refus.headers.get("content-type")).toContain("application/json");
    expect(await refus.json()).toMatchObject({ code: "REPONSE_EN_COURS", error: expect.any(String) });
    ouvrir();
    const evts = await evenements(ok);
    expect(texteDe(evts)).toBe("Un seul flux.");
    expect(evts[evts.length - 1]).toMatchObject({ type: "done", status: "TERMINE" });
    expect(fauxFetch).toHaveBeenCalledTimes(1);
    expect(await db.prisma.seoChatMessage.count({ where: { conversationId: id, role: "UTILISATEUR" } })).toBe(1);
    // Le verrou est libéré : un nouvel envoi passe.
    enfiler(() => reponseTexte(["Ok."]));
    fauxFetch.mockImplementation(async () => file.shift()!());
    const troisieme = await envoyer(id, "Troisième");
    expect(troisieme.status).toBe(200);
    expect(await evenements(troisieme)).toEqual(expect.arrayContaining([expect.objectContaining({ type: "done" })]));
  });

  it("la liste des conversations reste utilisable", async () => {
    await nouvelleConversation();
    const res = await liste.GET(new NextRequest(`${BASE}/conversations`));
    expect((await res.json()).conversations).toHaveLength(1);
  });
});
