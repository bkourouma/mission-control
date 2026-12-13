/**
 * Méta-outil `charger_outils` (lot 7), sans base : définition (LECTURE, aucune confirmation, coût 0, noyau), liste des groupes,
 * activation, refus ATOMIQUES (groupe inconnu, noyau, mélange valide + invalide). Le chemin complet (ligne REUSSI qui active le
 * groupe pour la requête suivante du modèle) est couvert par `moteur-groupes.integration.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { CHAT_LIMITS } from "../types";
import { creerOutilChargerOutils, messageGroupesInvalides, type DonneesChargerOutils } from "./charger-outils";
import { evaluerConfirmation, lancerOutil, schemaOutilApi, type ContexteOutil } from "./contrat";
import { GROUPE_NOYAU, NOM_CHARGER_OUTILS, NOMS_GROUPES, NOMS_GROUPES_CHARGEABLES } from "./groupes";
import { catalogueGroupes, groupeDe, OUTIL_CHARGER_OUTILS, problemesOutil } from "./registre";

/** Faux client : l'historique de la conversation ne contient qu'un appel réussi de `lire_positions`. */
function contexte(appeles: string[] = ["lire_positions"]): ContexteOutil {
  const prisma = {
    seoChatToolCall: {
      findMany: async (args: { where: { toolName?: string } }) => (args.where.toolName === NOM_CHARGER_OUTILS ? [] : appeles.map((toolName) => ({ toolName }))),
    },
  } as unknown as PrismaClient;
  return { prisma, maintenant: () => new Date("2026-12-12T12:00:00Z"), conversationId: "c1", acteur: "CHAT", siteId: null, plafondConfirmeUsd: null, confirme: false };
}

const outil = creerOutilChargerOutils({ catalogue: () => catalogueGroupes(), groupeDe: (n) => groupeDe(n) });

async function executer(groupes: string[] | null) {
  return outil.executer({ groupes }, contexte());
}

describe("définition", () => {
  it("LECTURE, aucune confirmation, coût estimé 0, groupe noyau, intègre et convertible pour l'API", async () => {
    expect(outil).toMatchObject({ nom: "charger_outils", genre: "LECTURE", groupe: GROUPE_NOYAU, confirmation: { mode: "JAMAIS" } });
    expect(OUTIL_CHARGER_OUTILS).toMatchObject({ nom: "charger_outils", genre: "LECTURE", groupe: GROUPE_NOYAU });
    expect(problemesOutil(outil)).toEqual([]);
    const evaluation = await evaluerConfirmation(outil, { groupes: ["suppressions"] }, contexte());
    expect(evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null, repli: false });
    const api = schemaOutilApi(outil);
    expect(api.function.description).toContain("Appelle-le quand tu as besoin d'un outil absent de ta liste");
    for (const g of NOMS_GROUPES_CHARGEABLES) expect(api.function.description).toContain(g);
    expect(api.function.parameters).toMatchObject({ required: ["groupes"], additionalProperties: false });
  });

  it("entrées bornées (tableau de 20 noms au plus, 60 caractères chacun)", () => {
    expect(outil.schema.safeParse({ groupes: Array(21).fill("suppressions") }).success).toBe(false);
    expect(outil.schema.safeParse({ groupes: ["x".repeat(61)] }).success).toBe(false);
    expect(outil.schema.safeParse({ groupes: null }).success).toBe(true);
    expect(outil.schema.safeParse({}).success).toBe(false);
  });
});

describe("sans groupes : liste", () => {
  it.each([[null], [[]]])("groupes = %j : tous les groupes, libellé, chargé ou non pour CETTE conversation, outils", async (groupes) => {
    const r = await executer(groupes as string[] | null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.donnees as Extract<DonneesChargerOutils, { mode: "liste" }>;
    expect(d.mode).toBe("liste");
    expect(d.groupes.map((g) => g.nom)).toEqual(NOMS_GROUPES);
    const parNom = Object.fromEntries(d.groupes.map((g) => [g.nom, g]));
    expect(parNom[GROUPE_NOYAU]!.charge).toBe(true);
    expect(parNom["positions-mots-cles"]!.charge).toBe(true); // lire_positions déjà appelé
    expect(parNom["suppressions"]!.charge).toBe(false);
    expect(parNom["positions-mots-cles"]!.outils).toContain("lire_positions");
    expect(parNom[GROUPE_NOYAU]!.outils).toContain("charger_outils");
    for (const g of d.groupes) expect(g.libelle.length).toBeGreaterThan(0);
  });
});

describe("avec groupes : activation", () => {
  it("active les groupes demandés et renvoie les noms de leurs outils (ordre stable, doublons fusionnés)", async () => {
    const r = await executer(["suppressions", "positions-mots-cles", "suppressions"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.donnees as Extract<DonneesChargerOutils, { mode: "activation" }>;
    expect(d.groupesActives.map((g) => g.nom)).toEqual(["positions-mots-cles", "suppressions"]);
    expect(d.groupesActives[1]!.outils).toContain("supprimer_site");
    expect(r.resume).toBe("Groupes activés : positions-mots-cles, suppressions");
  });

  const refus: Array<[string, string[]]> = [
    ["groupe inconnu", ["divers"]],
    ["noyau", ["noyau"]],
    ["mélange valide + invalide (atomique)", ["positions-mots-cles", "inconnu"]],
    ["nom avec espaces (noms exacts)", [" suppressions"]],
    ["casse différente", ["SUPPRESSIONS"]],
  ];
  it.each(refus)("%s : refusé, aucun groupe activé, message du serveur listant les groupes valides", async (_t, groupes) => {
    const r = await executer(groupes);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("ENTREES_INVALIDES");
    for (const g of NOMS_GROUPES_CHARGEABLES) expect(r.message).toContain(g);
    expect(r.message).toContain("aucun groupe activé");
    // Aucun nom reçu n'est recopié (texte venu du modèle).
    expect(r.message).not.toContain("divers");
    expect(r.message).not.toContain("inconnu (");
    expect(r.message.length).toBeLessThanOrEqual(CHAT_LIMITS.errorMessageMaxChars);
  });

  it("via lancerOutil (chemin du moteur) : un refus est un échec, donc non compté par l'état (ligne ECHOUE)", async () => {
    const res = await lancerOutil(outil, JSON.stringify({ groupes: ["positions-mots-cles", "noyau"] }), contexte(), { tag: "T" });
    expect(res).toMatchObject({ ok: false, code: "ENTREES_INVALIDES", message: messageGroupesInvalides(1, 2) });
    const ok = await lancerOutil(outil, JSON.stringify({ groupes: ["positions-mots-cles"] }), contexte(), { tag: "T" });
    expect(ok.ok).toBe(true);
    expect(ok.texteModele).toContain("lire_positions");
  });
});
