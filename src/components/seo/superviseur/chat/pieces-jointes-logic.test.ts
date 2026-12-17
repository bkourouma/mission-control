import { describe, expect, it } from "vitest";
import {
  cheminDocumentDepuisAppel,
  controlerFichiers,
  etatPastille,
  extractionEnCours,
  formaterTaille,
  LIMITES_PAR_DEFAUT,
} from "./pieces-jointes-logic";

const f = (nom: string, taille = 10) => new File([new Uint8Array(taille)], nom);

describe("pieces-jointes-logic", () => {
  it("formate les tailles", () => {
    expect(formaterTaille(500)).toBe("500\u00a0o");
    expect(formaterTaille(2048)).toBe("2\u00a0Ko");
    expect(formaterTaille(5 * 1024 * 1024)).toBe("5,0\u00a0Mo");
  });

  it("états de pastille : extraction en cours, prête, en échec", () => {
    expect(etatPastille({ statutExtraction: "EN_ATTENTE" }).etat).toBe("lecture");
    expect(etatPastille({ statutExtraction: "OK" }).etat).toBe("pret");
    expect(etatPastille({ statutExtraction: "ECHEC" }).etat).toBe("echec");
    expect(etatPastille({ statutExtraction: "REFUSE" }).etat).toBe("echec");
    expect(etatPastille({ statutExtraction: "NON_EXTRAIT" }).etat).toBe("info");
    expect(extractionEnCours({ statutExtraction: "EN_COURS" })).toBe(true);
    expect(extractionEnCours({ statutExtraction: "OK" })).toBe(false);
  });

  it("pré-contrôle : extension, taille, nombre", () => {
    const l = { tailleMaxOctets: 100, fichiersMax: 2 };
    const r = controlerFichiers([f("a.pdf"), f("b.exe"), f("c.txt", 500), f("d.md"), f("e.md")], 0, l);
    expect(r.acceptes.map((x) => x.name)).toEqual(["a.pdf", "d.md"]);
    expect(r.messages).toHaveLength(3);
    expect(r.messages.join(" ")).toContain("format non accepté");
    expect(r.messages.join(" ")).toContain("Au plus 2 fichiers");
    expect(controlerFichiers([f("x.pdf")], 5, LIMITES_PAR_DEFAUT).acceptes).toHaveLength(0);
  });

  it("repère le lien d'un document créé, seulement pour un appel réussi des outils documentaires", () => {
    const resume = "Document créé (12 mots). Écran : /seo/site_1/redaction/doc-9";
    expect(cheminDocumentDepuisAppel({ nom: "creer_document", statut: "REUSSI", resume })).toBe("/seo/site_1/redaction/doc-9");
    expect(cheminDocumentDepuisAppel({ nom: "modifier_document", statut: "REUSSI", resume })).toBe("/seo/site_1/redaction/doc-9");
    expect(cheminDocumentDepuisAppel({ nom: "creer_document", statut: "A_CONFIRMER", resume })).toBeNull();
    expect(cheminDocumentDepuisAppel({ nom: "lire_fichier_joint", statut: "REUSSI", resume })).toBeNull();
    expect(cheminDocumentDepuisAppel({ nom: "creer_document", statut: "REUSSI", resume: "Écran : https://evil.test/x" })).toBeNull();
  });
});
