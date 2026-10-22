import { describe, expect, it } from "vitest";
import { buildProposal } from "@/lib/seo/writing/types";
import {
  buildTitlesRequest,
  copyFeedback,
  draftsFromProposals,
  gaugeMinMarker,
  gaugePercent,
  htmlToPlainText,
  lengthStatusText,
  lengthTone,
  measuredLength,
  prepareCopyText,
  proposalStatus,
  proposeDisabledReason,
  updateDraft,
} from "./titles-logic";

const of = (n: number) => "a".repeat(n);

describe("statut de longueur", () => {
  it("titre idéal", () => {
    expect(lengthStatusText("title", of(54))).toBe("54 caractères : longueur idéale");
  });
  it("titre trop long", () => {
    expect(lengthStatusText("title", of(72))).toBe("72 caractères : trop long, risque d'être coupé dans Google");
  });
  it("titre trop court", () => {
    expect(lengthStatusText("title", of(22))).toBe("22 caractères : trop court");
  });
  it("bornes exactes du titre", () => {
    expect(proposalStatus("title", of(29))).toBe("short");
    expect(proposalStatus("title", of(30))).toBe("ok");
    expect(proposalStatus("title", of(60))).toBe("ok");
    expect(proposalStatus("title", of(61))).toBe("long");
  });
  it("bornes exactes de la description", () => {
    expect(proposalStatus("description", of(69))).toBe("short");
    expect(proposalStatus("description", of(70))).toBe("ok");
    expect(proposalStatus("description", of(160))).toBe("ok");
    expect(proposalStatus("description", of(161))).toBe("long");
  });
  it("singulier, vide et espaces", () => {
    expect(lengthStatusText("title", "a")).toBe("1 caractère : trop court");
    expect(lengthStatusText("title", "   ")).toBe("0 caractère : trop court");
    expect(measuredLength("  a   b \n c ")).toBe(5);
  });
  it("s'accorde avec buildProposal du contrat", () => {
    for (const n of [1, 10, 30, 55, 60, 61, 90]) {
      expect(proposalStatus("title", of(n))).toBe(buildProposal("title", of(n)).status);
    }
  });
});

describe("ton et jauge", () => {
  it("chaque ton a un symbole (couleur jamais seule)", () => {
    for (const s of ["ok", "short", "long"] as const) expect(lengthTone(s).symbol.length).toBeGreaterThan(0);
    expect(lengthTone("ok").text).toBe("text-ok");
    expect(lengthTone("long").text).not.toBe(lengthTone("short").text);
  });
  it("pourcentage de la longueur maximale, borné", () => {
    expect(gaugePercent("title", of(30))).toBe(50);
    expect(gaugePercent("title", of(60))).toBe(100);
    expect(gaugePercent("title", of(120))).toBe(100);
    expect(gaugePercent("title", "")).toBe(0);
    expect(gaugePercent("description", of(80))).toBe(50);
  });
  it("repère du minimum", () => {
    expect(gaugeMinMarker("title")).toBe(50);
    expect(gaugeMinMarker("description")).toBe(44);
  });
});

describe("modification d'une proposition", () => {
  const proposals = {
    titles: [buildProposal("title", "A"), buildProposal("title", "B"), buildProposal("title", "C")],
    descriptions: [buildProposal("description", "D"), buildProposal("description", "E"), buildProposal("description", "F")],
  };
  it("initialise les champs", () => {
    expect(draftsFromProposals(proposals)).toEqual({ titles: ["A", "B", "C"], descriptions: ["D", "E", "F"] });
  });
  it("met à jour une seule proposition sans muter l'original", () => {
    const drafts = draftsFromProposals(proposals);
    const next = updateDraft(drafts, "title", 1, of(54));
    expect(next.titles).toEqual(["A", of(54), "C"]);
    expect(drafts.titles[1]).toBe("B");
    expect(next.descriptions).toBe(drafts.descriptions);
    expect(lengthStatusText("title", next.titles[1])).toBe("54 caractères : longueur idéale");
  });
  it("ignore un index hors limites", () => {
    const drafts = draftsFromProposals(proposals);
    expect(updateDraft(drafts, "description", 5, "x")).toBe(drafts);
    expect(updateDraft(drafts, "description", -1, "x")).toBe(drafts);
  });
});

describe("texte copié", () => {
  it("retire les espaces et réduit les retours à la ligne", () => {
    expect(prepareCopyText("  Mon titre \n  suite  ")).toBe("Mon titre suite");
  });
  it("messages de copie", () => {
    expect(copyFeedback(true, "Titre")).toBe("Titre copié dans le presse-papiers.");
    expect(copyFeedback(false, "Titre")).toContain("La copie a échoué");
  });
});

describe("activation", () => {
  it("désactivé sans mot-clé ni contenu", () => {
    expect(proposeDisabledReason({ keyword: " ", content: "<p> </p>" })).toContain("mot-clé ou écrivez");
  });
  it("désactivé avec du contenu mais sans mot-clé (le serveur exige un mot-clé)", () => {
    expect(proposeDisabledReason({ keyword: "", content: "<p>Du texte</p>" })).toContain("mot-clé cible");
  });
  it("actif avec un mot-clé, même sans contenu", () => {
    expect(proposeDisabledReason({ keyword: "audit seo", content: "" })).toBeNull();
  });
});

describe("demande", () => {
  it("omet titre et contenu vides", () => {
    expect(buildTitlesRequest({ keyword: " audit ", title: " ", content: "<p></p>" })).toEqual({ keyword: "audit" });
  });
  it("envoie le contenu en texte brut", () => {
    const req = buildTitlesRequest({ keyword: "a", title: " T ", content: "<h2>Titre</h2><p>Un &amp; deux<br>trois</p>" });
    expect(req.title).toBe("T");
    expect(req.content).toBe("Titre\nUn & deux\ntrois");
  });
  it("htmlToPlainText décode les entités courantes", () => {
    expect(htmlToPlainText("<p>l&#39;été&nbsp;&lt;b&gt;</p>")).toBe("l'été <b>");
  });
});
