/**
 * État des groupes chargés (lot 7), sans base : lecture des entrées stockées de `charger_outils` et forme des requêtes (bornées,
 * `select` minimal, `distinct`, refus exclus). La sémantique contre une vraie base est dans `moteur-groupes.integration.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { CODES_SANS_CHARGEMENT, groupesChargesDeConversation, groupesDemandesDans } from "./groupes-etat";
import { GROUPE_NOYAU, NOM_CHARGER_OUTILS } from "./groupes";

describe("groupesDemandesDans", () => {
  it("retient les seuls noms valides et chargeables, sans doublon", () => {
    expect(groupesDemandesDans(JSON.stringify({ groupes: ["positions-mots-cles", "suppressions", "positions-mots-cles"] }))).toEqual([
      "positions-mots-cles",
      "suppressions",
    ]);
    expect(groupesDemandesDans(JSON.stringify({ groupes: ["noyau", "inconnu", " suppressions", "SUPPRESSIONS", 3, null] }))).toEqual([]);
  });

  it("entrées illisibles ou sans liste : rien", () => {
    for (const v of ["", "{", "null", "[]", '"suppressions"', JSON.stringify({ groupes: null }), JSON.stringify({ groupe: ["suppressions"] }), null, undefined]) {
      expect(groupesDemandesDans(v as string | null | undefined)).toEqual([]);
    }
  });
});

function fauxPrisma(chargements: Array<{ inputsJson: string }>, appeles: Array<{ toolName: string }>) {
  const requetes: unknown[] = [];
  const prisma = {
    seoChatToolCall: {
      findMany: async (args: { where: { toolName?: string } }) => {
        requetes.push(args);
        return args.where.toolName === NOM_CHARGER_OUTILS ? chargements : appeles;
      },
    },
  } as unknown as PrismaClient;
  return { prisma, requetes };
}

describe("groupesChargesDeConversation", () => {
  const groupeDe = (nom: string) => ({ lire_positions: "positions-mots-cles", supprimer_site: "suppressions", lister_sites: "noyau" })[nom];

  it("noyau toujours présent ; groupes des charger_outils réussis + groupes des outils appelés", async () => {
    const { prisma } = fauxPrisma(
      [{ inputsJson: JSON.stringify({ groupes: ["trafic-audit"] }) }, { inputsJson: "illisible" }],
      [{ toolName: "lire_positions" }, { toolName: "lister_sites" }, { toolName: "outil_disparu" }, { toolName: NOM_CHARGER_OUTILS }],
    );
    const charges = await groupesChargesDeConversation(prisma, "c1", groupeDe);
    expect([...charges].sort()).toEqual([GROUPE_NOYAU, "positions-mots-cles", "trafic-audit"].sort());
  });

  it("conversation vide : le noyau seul", async () => {
    const { prisma } = fauxPrisma([], []);
    expect([...(await groupesChargesDeConversation(prisma, "c1", groupeDe))]).toEqual([GROUPE_NOYAU]);
  });

  it("requêtes bornées : conversation, statut REUSSI, select minimal, distinct ; refus OUTIL_NON_CHARGE / OUTIL_INCONNU exclus (lignes sans code gardées)", async () => {
    const { prisma, requetes } = fauxPrisma([], []);
    await groupesChargesDeConversation(prisma, "conv-x", groupeDe);
    expect(requetes).toHaveLength(2);
    expect(requetes[0]).toEqual({
      where: { conversationId: "conv-x", toolName: NOM_CHARGER_OUTILS, status: "REUSSI" },
      select: { inputsJson: true },
      distinct: ["inputsJson"],
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], // appels les plus récents d'abord
      take: expect.any(Number),
    });
    expect(requetes[1]).toEqual({
      // une ligne A_CONFIRMER (jamais confirmée ni lancée) ne charge rien
      where: { conversationId: "conv-x", status: { not: "A_CONFIRMER" }, OR: [{ errorCode: null }, { errorCode: { notIn: [...CODES_SANS_CHARGEMENT] } }] },
      select: { toolName: true },
      distinct: ["toolName"],
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: expect.any(Number),
    });
    expect(CODES_SANS_CHARGEMENT).toEqual(["OUTIL_NON_CHARGE", "OUTIL_INCONNU"]);
  });
});
