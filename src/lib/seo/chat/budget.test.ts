import { describe, expect, it } from "vitest";
import { estimerCoutMaxRequete, evaluerBudget } from "./budget";
import { CHAT_MAX_JETONS_SORTIE, type RequeteModele } from "./moteur-types";
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { DEFAULT_CHAT_MODEL } from "./types";

const base = { depenseChatUsd: 1.2, plafondChatUsd: 10, depenseGlobaleUsd: 5, plafondGlobalUsd: 30, coutMaxEstimeUsd: 0.1 };

describe("evaluerBudget", () => {
  it("accepte sous les deux plafonds", () => {
    const v = evaluerBudget(base);
    expect(v).toMatchObject({ ok: true, raison: null, message: null });
    expect(v.etat).toEqual({ depenseMoisUsd: 1.2, plafondUsd: 10, plafondAtteint: false, depenseGlobaleUsd: 5, plafondGlobalUsd: 30 });
  });

  it("refuse quand l'estimation fait dépasser le plafond du chat, avec le message exact", () => {
    const v = evaluerBudget({ ...base, depenseChatUsd: 9.98, coutMaxEstimeUsd: 0.5 });
    expect(v.ok).toBe(false);
    expect(v.raison).toBe("CHAT");
    expect(v.message).toBe("Le plafond mensuel du chat est atteint (9,98 $ sur 10,00 $) : relevez-le dans les réglages du chat ou attendez le mois prochain.");
    expect(v.etat.plafondAtteint).toBe(false);
  });

  it("accepte pile au plafond (marge d'arrondi)", () => {
    expect(evaluerBudget({ ...base, depenseChatUsd: 9.9, coutMaxEstimeUsd: 0.1 + 1e-12 }).ok).toBe(true);
  });

  it("refuse sur le plafond global quand le chat passe", () => {
    const v = evaluerBudget({ ...base, depenseGlobaleUsd: 29.95, coutMaxEstimeUsd: 0.2 });
    expect(v).toMatchObject({ ok: false, raison: "GLOBAL" });
    expect(v.message).toContain("Le plafond mensuel d'IA de l'application est atteint (29,95 $ sur 30,00 $)");
    expect(v.message).toContain("Paramètres › IA");
  });

  it("examine le plafond du chat d'abord quand les deux sont dépassés", () => {
    expect(evaluerBudget({ ...base, depenseChatUsd: 10, depenseGlobaleUsd: 30 }).raison).toBe("CHAT");
  });

  it("plafondAtteint : chat ou global, dépense >= plafond", () => {
    expect(evaluerBudget({ ...base, depenseChatUsd: 10 }).etat.plafondAtteint).toBe(true);
    expect(evaluerBudget({ ...base, depenseGlobaleUsd: 30 }).etat.plafondAtteint).toBe(true);
    expect(evaluerBudget({ ...base, depenseChatUsd: 9.999 }).etat.plafondAtteint).toBe(false);
  });

  it("traite un coût estimé invalide comme 0", () => {
    for (const c of [NaN, -5, Infinity]) expect(evaluerBudget({ ...base, coutMaxEstimeUsd: c }).ok).toBe(true);
    expect(evaluerBudget({ ...base, depenseChatUsd: 10.5, coutMaxEstimeUsd: NaN }).ok).toBe(false);
  });
});

describe("estimerCoutMaxRequete", () => {
  const requete: RequeteModele = {
    modele: DEFAULT_CHAT_MODEL,
    systeme: [{ texte: "a".repeat(1000), stable: true }, { texte: "b".repeat(500), stable: false }],
    messages: [{ role: "user", content: "bonjour" }],
    outils: [],
    sansOutil: false,
  };

  it("somme systeme + messages + outils et utilise le plafond de sortie par défaut", () => {
    const chars = 1500 + JSON.stringify(requete.messages).length + JSON.stringify(requete.outils).length;
    expect(estimerCoutMaxRequete(requete)).toBe(estimateMaxCostUsd(DEFAULT_CHAT_MODEL, { inputChars: chars, maxOutputTokens: CHAT_MAX_JETONS_SORTIE }));
  });

  it("respecte maxJetonsSortie et croît avec l'entrée", () => {
    const petit = estimerCoutMaxRequete({ ...requete, maxJetonsSortie: 100 });
    expect(petit).toBeLessThan(estimerCoutMaxRequete(requete));
    expect(estimerCoutMaxRequete({ ...requete, maxJetonsSortie: 100, messages: [{ role: "user", content: "x".repeat(50_000) }] })).toBeGreaterThan(petit);
  });
});
