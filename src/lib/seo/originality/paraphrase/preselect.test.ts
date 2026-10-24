import { describe, expect, it } from "vitest";
import { preselectPairs, splitSentences, stemWord } from "./preselect";

const SOURCE =
  "L'isolation thermique des combles permet de réduire fortement les déperditions de chaleur en hiver. " +
  "Les propriétaires peuvent bénéficier d'aides financières pour financer ces travaux de rénovation.";

const REFORMULATED =
  "Réduire les déperditions de chaleur pendant l'hiver devient possible grâce à une bonne isolation thermique des combles.";

const UNRELATED = "Notre équipe vous accompagne chaque jour avec sérieux dans la gestion complète de vos projets immobiliers.";

function pieces(text: string, ranges: { start: number; end: number }[]): string[] {
  return ranges.map((r) => text.slice(r.start, r.end));
}

describe("splitSentences", () => {
  it("coupe sur . ! ? … et sauts de ligne avec des offsets exacts", () => {
    const text = "Première phrase ici. Deuxième phrase ! Troisième ? Quatrième…\nCinquième sans point";
    expect(pieces(text, splitSentences(text))).toEqual([
      "Première phrase ici.",
      "Deuxième phrase !",
      "Troisième ?",
      "Quatrième…",
      "Cinquième sans point",
    ]);
  });

  it("ne coupe pas sur les abréviations, nombres et adresses", () => {
    const text = "M. Dupont a payé 3.5 millions d'euros etc. pour le n°1 sur www.exemple.fr hier. Suite du texte.";
    const parts = pieces(text, splitSentences(text));
    expect(parts).toEqual([
      "M. Dupont a payé 3.5 millions d'euros etc. pour le n°1 sur www.exemple.fr hier.",
      "Suite du texte.",
    ]);
  });

  it("gère un texte vide ou blanc", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("  \n \n ")).toEqual([]);
  });
});

describe("stemWord", () => {
  it("rapproche pluriels, féminins et dérivations", () => {
    expect(stemWord("isolants")).toBe(stemWord("isolant"));
    expect(stemWord("ameliorer")).toBe(stemWord("amelioration"));
    expect(stemWord("grandes")).toBe(stemWord("grande"));
    expect(stemWord("eau")).toBe("eau");
  });
});

describe("preselectPairs", () => {
  const sources = [{ id: "s1", text: SOURCE }];

  it("détecte une phrase reformulée avec la bonne source et des offsets exacts", () => {
    const text = `${UNRELATED} ${REFORMULATED} ${UNRELATED}`;
    const pairs = preselectPairs({ text, sources, copied: [] });
    expect(pairs).toHaveLength(1);
    const p = pairs[0];
    expect(p.id).toBe(1);
    expect(p.sourceId).toBe("s1");
    expect(text.slice(p.start, p.end)).toBe(p.text);
    expect(p.text).toBe(REFORMULATED);
    expect(p.sourceText).toBe("L'isolation thermique des combles permet de réduire fortement les déperditions de chaleur en hiver.");
    expect(p.wordCount).toBeGreaterThanOrEqual(7);
    expect(p.similarity).toBeGreaterThan(0.45);
    expect(p.similarity).toBeLessThanOrEqual(1);
    expect(p.similarity).toBe(Math.round(p.similarity * 1000) / 1000);
  });

  it("ignore une phrase sans rapport", () => {
    expect(preselectPairs({ text: UNRELATED, sources, copied: [] })).toEqual([]);
  });

  it("écarte une phrase qui recouvre, même partiellement, un passage copié", () => {
    const text = `Introduction sans importance pour le sujet traité ici. ${REFORMULATED}`;
    const start = text.indexOf(REFORMULATED);
    expect(preselectPairs({ text, sources, copied: [] })).toHaveLength(1);
    expect(preselectPairs({ text, sources, copied: [{ start: start + 20, end: start + 40 }] })).toEqual([]);
    expect(preselectPairs({ text, sources, copied: [{ start: start - 5, end: start + 3 }] })).toEqual([]);
    // Un passage voisin qui ne recouvre pas ne l'écarte pas.
    expect(preselectPairs({ text, sources, copied: [{ start: 0, end: start - 1 }] })).toHaveLength(1);
  });

  it("écarte une copie quasi exacte", () => {
    const copy = "L'isolation thermique des combles permet de réduire fortement les déperditions de chaleur en hiver.";
    expect(preselectPairs({ text: copy, sources, copied: [] })).toEqual([]);
  });

  it("ignore les phrases trop courtes ou trop longues", () => {
    const short = "Isolation thermique des combles en hiver.";
    const long = `${REFORMULATED.replace(/\.$/, "")} ${"et ".repeat(70)}voilà.`;
    expect(preselectPairs({ text: short, sources, copied: [] })).toEqual([]);
    expect(preselectPairs({ text: long, sources, copied: [] })).toEqual([]);
  });

  it("ignore les phrases composées surtout de citations", () => {
    const text = "« Réduire les déperditions de chaleur pendant l'hiver grâce à une bonne isolation thermique des combles ».";
    expect(preselectPairs({ text, sources, copied: [] })).toEqual([]);
  });

  it("reconnaît accents et pluriels", () => {
    const src = [{ id: "a", text: "Les isolants thermiques performants réduisent la consommation énergétique des bâtiments anciens." }];
    const text = "Un isolant thermique performant réduit sensiblement la consommation énergétique d'un bâtiment ancien.";
    const pairs = preselectPairs({ text, sources: src, copied: [] });
    expect(pairs).toHaveLength(1);
    expect(pairs[0].sourceId).toBe("a");
  });

  it("garde une seule source par phrase : la plus proche, puis la première en cas d'égalité", () => {
    const text = REFORMULATED;
    const far = { id: "far", text: "Les combles perdus demandent une isolation thermique soignée avant l'hiver prochain." };
    const twin1 = { id: "t1", text: SOURCE };
    const twin2 = { id: "t2", text: SOURCE };
    const pairs = preselectPairs({ text, sources: [far, twin1, twin2], copied: [] });
    expect(pairs).toHaveLength(1);
    expect(pairs[0].sourceId).toBe("t1");
  });

  it("plafonne à maxPairs de façon déterministe, triées par position et numérotées", () => {
    const topics = [
      ["boulangerie", "farine", "levain", "croissants", "pétrissage", "fournée"],
      ["jardinage", "tomates", "arrosage", "compost", "semis", "potager"],
      ["voiture", "moteur", "freins", "pneus", "garage", "entretien"],
      ["musique", "guitare", "accords", "partition", "concert", "répétition"],
    ];
    const sourceSentences = topics.map((w) => `Pour réussir la ${w[0]}, il faut maîtriser ${w[1]}, ${w[2]}, ${w[3]}, ${w[4]} et ${w[5]} chaque semaine.`);
    const textSentences = topics.map((w) => `Chaque semaine, ${w[5]}, ${w[4]}, ${w[3]}, ${w[2]} et ${w[1]} comptent pour la ${w[0]} réussie.`);
    const sourcesList = sourceSentences.map((t, i) => ({ id: `src${i}`, text: t }));
    const text = textSentences.join(" ");
    const all = preselectPairs({ text, sources: sourcesList, copied: [] });
    expect(all).toHaveLength(4);
    expect(all.map((p) => p.id)).toEqual([1, 2, 3, 4]);
    expect(all.map((p) => p.sourceId)).toEqual(["src0", "src1", "src2", "src3"]);
    const two = preselectPairs({ text, sources: sourcesList, copied: [], maxPairs: 2 });
    expect(two).toHaveLength(2);
    expect(two.map((p) => p.id)).toEqual([1, 2]);
    expect(two[0].start).toBeLessThan(two[1].start);
    // Égalité de similarité : positions les plus tôt gardées.
    expect(two.map((p) => p.sourceId)).toEqual(["src0", "src1"]);
    expect(preselectPairs({ text, sources: sourcesList, copied: [], maxPairs: 2 })).toEqual(two);
  });

  it("gère les cas dégradés sans exception", () => {
    expect(preselectPairs({ text: "", sources, copied: [] })).toEqual([]);
    expect(preselectPairs({ text: REFORMULATED, sources: [], copied: [] })).toEqual([]);
    expect(preselectPairs({ text: REFORMULATED, sources: [{ id: "x", text: "" }], copied: [] })).toEqual([]);
    expect(preselectPairs({ text: REFORMULATED, sources, copied: [], maxPairs: 0 })).toEqual([]);
    expect(preselectPairs({ text: REFORMULATED, sources, copied: [], maxPairs: -3 })).toEqual([]);
    expect(preselectPairs({ text: "   \n\n  ", sources, copied: [] })).toEqual([]);
  });

  it("reste rapide sur un gros volume (35 sources de 60 000 caractères, texte de 3 000 mots)", () => {
    const vocab = Array.from({ length: 4000 }, (_, i) => `mot${i.toString(36)}abc`);
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    const sentence = () => {
      const words: string[] = [];
      for (let k = 0; k < 14; k++) words.push(vocab[rand() % vocab.length]);
      return `${words.join(" ")}.`;
    };
    const bigSources = Array.from({ length: 35 }, (_, i) => {
      let t = "";
      while (t.length < 60000) t += `${sentence()} `;
      return { id: `big${i}`, text: t };
    });
    let text = "";
    while (text.split(" ").length < 3000) text += `${sentence()} `;
    const started = Date.now();
    const pairs = preselectPairs({ text, sources: bigSources, copied: [] });
    const elapsed = Date.now() - started;
    expect(pairs.length).toBeLessThanOrEqual(30);
    expect(elapsed).toBeLessThan(10000);
  });
});
