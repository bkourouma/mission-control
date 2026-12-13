/**
 * MESURE (lot 7) : taille des définitions d'outils envoyées au modèle, en caractères (`JSON.stringify` de `outilsPourApi`) et en
 * jetons estimés (`estimateInputTokens`, 2,5 caractères par jeton, par excès), pour le noyau seul, chaque groupe, et tout le
 * registre ; plus l'invite système stable. Le tableau est affiché (console.log) ; les assertions fixent les cibles :
 * - noyau < 15 000 jetons estimés ; noyau + invite stable <= 15 000 jetons (appel simple <= 0,03 $ à 2 $ le million de jetons) ;
 * - tout le registre reste du même ordre de grandeur qu'avant le lot 7 (~160 Ko, ~68 000 jetons) : c'est ce qui partait avant.
 */
import { describe, expect, it } from "vitest";
import { estimateInputTokens } from "@/lib/seo/ai/pricing";
import { construireBlocStable } from "../contexte";
import { GROUPE_NOYAU, NOMS_GROUPES, NOMS_GROUPES_CHARGEABLES } from "./groupes";
import { catalogueGroupes, outilsPourApi } from "./registre";

const PRIX_ENTREE_USD_PAR_MILLION = 2;
const taille = (valeur: unknown) => JSON.stringify(valeur).length;

describe("taille des définitions envoyées au modèle", () => {
  it("noyau, chaque groupe, tout le registre, invite stable : tableau et cibles", () => {
    const noyau = outilsPourApi();
    const tout = outilsPourApi(undefined, NOMS_GROUPES);
    const invite = construireBlocStable();
    const catalogue = catalogueGroupes();

    const lignes: Array<{ quoi: string; outils: number; caracteres: number; jetons: number }> = [];
    const ajouter = (quoi: string, outils: number, caracteres: number) => lignes.push({ quoi, outils, caracteres, jetons: estimateInputTokens(caracteres) });
    ajouter(`noyau seul (${GROUPE_NOYAU})`, noyau.length, taille(noyau));
    for (const g of NOMS_GROUPES_CHARGEABLES) {
      const avec = outilsPourApi(undefined, [g]);
      const seuls = avec.filter((o) => !noyau.some((n) => n.function.name === o.function.name));
      ajouter(`groupe ${g} (sans le noyau)`, seuls.length, taille(seuls));
      expect(seuls.length, g).toBe(catalogue.find((c) => c.nom === g)!.outils.length);
    }
    ajouter("AVANT : tout le registre", tout.length, taille(tout));
    ajouter("APRÈS : noyau seul", noyau.length, taille(noyau));
    ajouter("invite système stable", 0, invite.length);
    ajouter("APRÈS : noyau + invite stable", noyau.length, taille(noyau) + invite.length);

    console.log(
      "\nDéfinitions d'outils envoyées au modèle (jetons estimés à 2,5 car./jeton) :\n" +
        lignes.map((l) => `${l.quoi.padEnd(48)} ${String(l.outils).padStart(4)} outils ${String(l.caracteres).padStart(8)} car. ${String(l.jetons).padStart(7)} jetons`).join("\n") +
        `\nCoût d'entrée d'un appel simple (noyau + invite stable) à ${PRIX_ENTREE_USD_PAR_MILLION} $/M : ` +
        `${((estimateInputTokens(taille(noyau) + invite.length) * PRIX_ENTREE_USD_PAR_MILLION) / 1e6).toFixed(4)} $ ` +
        `(avant : ${((estimateInputTokens(taille(tout) + invite.length) * PRIX_ENTREE_USD_PAR_MILLION) / 1e6).toFixed(4)} $)\n`,
    );

    const jetonsNoyau = estimateInputTokens(taille(noyau));
    const jetonsNoyauInvite = estimateInputTokens(taille(noyau) + invite.length);
    expect(jetonsNoyau).toBeLessThan(15_000);
    expect(jetonsNoyauInvite).toBeLessThanOrEqual(15_000);
    expect((jetonsNoyauInvite * PRIX_ENTREE_USD_PAR_MILLION) / 1e6).toBeLessThanOrEqual(0.03);
    // Tout le registre : même ordre de grandeur qu'avant (~68 000 jetons), et bien plus lourd que le noyau.
    const jetonsTout = estimateInputTokens(taille(tout));
    expect(jetonsTout).toBeGreaterThan(30_000);
    expect(jetonsTout).toBeLessThan(150_000);
    expect(jetonsTout).toBeGreaterThan(4 * jetonsNoyau);
  });
});
