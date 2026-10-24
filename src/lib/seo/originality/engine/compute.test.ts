import { describe, expect, it } from "vitest";
import { computeOriginality } from "./index";
import { hasLoneSurrogate, join, joinSeps, makeWords, mkSource, wordsOf } from "./test-utils";

/** Texte « indépendant » : mots tirés d'une graine à part. */
const filler = (seed: number, n: number) => makeWords(seed, n);

describe("computeOriginality — cas de base", () => {
  it("texte identique à une source : score 0, un seul passage couvrant tout le texte", () => {
    const words = makeWords(1, 60);
    const text = join(words) + ".";
    const r = computeOriginality({ text, sources: [mkSource("s1", text)] });
    expect(r.score).toBe(0);
    expect(r.level).toBe("low");
    expect(r.wordCount).toBe(60);
    expect(r.copiedWordCount).toBe(60);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]).toMatchObject({ start: 0, end: text.length - 1, wordCount: 60, sourceId: "s1" });
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0].wordCount).toBe(60);
    expect(r.sourcesCompared).toBe(1);
    expect(r.failures).toEqual([]);
    expect(r.repeats).toEqual([]);
  });

  it("texte identique avec casse, ponctuation et espaces différents : score 0", () => {
    const words = makeWords(2, 40);
    const text = joinSeps(words, 5).toUpperCase();
    const r = computeOriginality({ text, sources: [mkSource("s1", join(words))] });
    expect(r.score).toBe(0);
    expect(r.copiedWordCount).toBe(40);
  });

  it("texte indépendant : score 100, aucun passage, source comptée mais absente de sources", () => {
    const text = join(makeWords(3, 5000));
    const r = computeOriginality({ text, sources: [mkSource("s1", join(makeWords(4, 5000)))] });
    expect(r.score).toBe(100);
    expect(r.level).toBe("good");
    expect(r.wordCount).toBe(5000);
    expect(r.copiedWordCount).toBe(0);
    expect(r.passages).toEqual([]);
    expect(r.sources).toEqual([]);
    expect(r.sourcesCompared).toBe(1);
  });

  it("copie partielle : nombre exact de mots copiés et positions exactes", () => {
    const source = makeWords(4, 100);
    const copy = source.slice(20, 50);
    const pre = filler(2, 60);
    const post = filler(3, 60);
    const text = join([...pre, ...copy, ...post]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(source))] });
    const start = text.indexOf(join(copy));
    expect(r.wordCount).toBe(150);
    expect(r.copiedWordCount).toBe(30);
    expect(r.score).toBe(80);
    expect(r.level).toBe("watch");
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]).toMatchObject({ start, end: start + join(copy).length, wordCount: 30, sourceId: "s1" });
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(join(copy));
  });

  it("métadonnées de la source reprises de l'entrée, wordCount = mots de la source", () => {
    const source = makeWords(4, 100);
    const text = join([...filler(2, 20), ...source.slice(0, 15), ...filler(3, 20)]);
    const r = computeOriginality({
      text,
      sources: [
        mkSource("c1", join(source), {
          kind: "COMPETITOR",
          label: "Page concurrente",
          url: "https://exemple.test/page",
          documentId: null,
          position: 3,
        }),
      ],
    });
    expect(r.sources).toEqual([
      { id: "c1", kind: "COMPETITOR", label: "Page concurrente", url: "https://exemple.test/page", documentId: null, position: 3, wordCount: 100 },
    ]);
  });
});

describe("computeOriginality — normalisation (casse, accents, ponctuation)", () => {
  const original =
    "L’été dernier, nous avons préparé une rénovation complète de l’appartement près de la plage avec beaucoup de soin";
  const cas = [
    { nom: "majuscules, apostrophes droites, ponctuation", variante: "L'ÉTÉ DERNIER, NOUS AVONS PRÉPARÉ UNE RÉNOVATION COMPLÈTE DE L'APPARTEMENT PRÈS DE LA PLAGE AVEC BEAUCOUP DE SOIN !", dernier: "SOIN" },
    { nom: "accents décomposés (NFD)", variante: original.normalize("NFD"), dernier: "soin" },
    { nom: "apostrophes typographiques et ponctuation variée", variante: "l’été dernier ; nous avons préparé une rénovation complète – de l’appartement (près de la plage), avec beaucoup de soin...", dernier: "soin" },
    { nom: "apostrophe modificative U+02BC", variante: "lʼété dernier nous avons préparé une rénovation complète de lʼappartement près de la plage avec beaucoup de soin", dernier: "soin" },
    { nom: "texte sans accents du tout", variante: "l'ete dernier nous avons prepare une renovation complete de l'appartement pres de la plage avec beaucoup de soin", dernier: "soin" },
    { nom: "séparateurs HTML aplatis", variante: original.replace(/ /g, "\n\t "), dernier: "soin" },
  ];

  it.each(cas)("copie détectée malgré : $nom", ({ variante, dernier }) => {
    const prefix = joinSeps(filler(6, 25), 1) + "\n";
    const suffix = "\n" + joinSeps(filler(7, 25), 2);
    const text = prefix + variante + suffix;
    const source = join(filler(5, 30)) + " " + original + " " + join(filler(8, 30));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.copiedWordCount).toBe(18);
    expect(r.passages).toHaveLength(1);
    const p = r.passages[0];
    expect(p.wordCount).toBe(18);
    expect(p.start).toBe(prefix.length);
    expect(p.end).toBe(prefix.length + variante.lastIndexOf(dernier) + dernier.length);
  });

  it("source avec accents décomposés, texte composé", () => {
    const original2 = "Nous préparons également une rénovation énergétique complète pour la région";
    const text = join(filler(6, 20)) + " " + original2 + " " + join(filler(7, 20));
    const source = join(filler(5, 20)) + " " + original2.normalize("NFD") + " " + join(filler(8, 20));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.copiedWordCount).toBe(10);
  });
});

describe("computeOriginality — seuil de 8 mots et insertions", () => {
  it("copie coupée par une insertion : deux tronçons de 20 mots", () => {
    const s = makeWords(10, 40);
    const ins = makeWords(11, 3);
    const a = join(s.slice(0, 20));
    const b = join(s.slice(20));
    const text = join(filler(12, 30)) + " " + a + " " + join(ins) + " " + b + " " + join(filler(13, 30));
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.copiedWordCount).toBe(40);
    expect(r.passages).toHaveLength(2);
    expect(r.passages[0]).toMatchObject({ start: text.indexOf(a), end: text.indexOf(a) + a.length, wordCount: 20 });
    expect(r.passages[1]).toMatchObject({ start: text.indexOf(b), end: text.indexOf(b) + b.length, wordCount: 20 });
    expect(r.passages[0].start).toBeLessThan(r.passages[1].start);
  });

  it.each([
    { n: 6, attendu: 0 },
    { n: 7, attendu: 0 },
    { n: 8, attendu: 8 },
    { n: 9, attendu: 9 },
  ])("passage copié de $n mots : $attendu mots retenus", ({ n, attendu }) => {
    const s = makeWords(14, 40);
    const copy = s.slice(5, 5 + n);
    const text = join([...filler(15, 30), ...copy, ...filler(16, 30)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.copiedWordCount).toBe(attendu);
    expect(r.passages).toHaveLength(attendu === 0 ? 0 : 1);
    if (attendu > 0) expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(join(copy));
  });

  it("copie courte non détectée : la source reste comptée mais absente de sources", () => {
    const s = makeWords(14, 40);
    const text = join([...filler(15, 30), ...s.slice(0, 7), ...filler(16, 30)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.sources).toEqual([]);
    expect(r.sourcesCompared).toBe(1);
    expect(r.score).toBe(100);
  });

  it("copied > 0 implique score <= 99 (8 mots copiés sur 2000)", () => {
    const s = makeWords(17, 30);
    const text = join([...s.slice(0, 8), ...filler(18, 1992)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.wordCount).toBe(2000);
    expect(r.copiedWordCount).toBe(8);
    expect(r.score).toBe(99);
    expect(r.level).toBe("good");
  });
});

describe("computeOriginality — citations « »", () => {
  const s = makeWords(20, 40);
  const bruit = (seed: number) => join(filler(seed, 25));

  it("citation entre « » exclue : aucun passage, mots comptés dans wordCount", () => {
    const text = `${bruit(21)} « ${join(s.slice(0, 12))} » ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toEqual([]);
    expect(r.copiedWordCount).toBe(0);
    expect(r.wordCount).toBe(25 + 12 + 25);
    expect(r.score).toBe(100);
  });

  it("citation courte (< 8 mots) : aucun passage et mots comptés", () => {
    const text = `${bruit(21)} « ${join(s.slice(0, 5))} » ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toEqual([]);
    expect(r.wordCount).toBe(55);
  });

  it("citation au milieu d'une copie : la copie est coupée en deux passages", () => {
    const left = join(s.slice(0, 8));
    const right = join(s.slice(13, 24));
    const text = `${bruit(21)} ${left} « ${join(s.slice(8, 13))} » ${right} ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toHaveLength(2);
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(left);
    expect(text.slice(r.passages[1].start, r.passages[1].end)).toBe(right);
    expect(r.passages.map((p) => p.wordCount)).toEqual([8, 11]);
    expect(r.copiedWordCount).toBe(19);
  });

  it("« non fermé » ignoré : rien n'est exclu", () => {
    const copy = join(s.slice(0, 12));
    const text = `${bruit(21)} « ${copy} ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.copiedWordCount).toBe(12);
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(copy);
  });

  it("» sans ouverture ignoré", () => {
    const copy = join(s.slice(0, 12));
    const text = `${bruit(21)} ${copy} » ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.copiedWordCount).toBe(12);
    const text2 = `${bruit(21)} » ${copy} ${bruit(22)}`;
    expect(computeOriginality({ text: text2, sources: [mkSource("s1", join(s))] }).copiedWordCount).toBe(12);
  });

  it("citations imbriquées : tout ce qui est dans la plus externe est exclu", () => {
    const apres = join(s.slice(12, 24));
    const text = `${bruit(21)} « ${join(s.slice(0, 4))} « ${join(s.slice(4, 8))} » ${join(s.slice(8, 12))} » ${apres} ${bruit(22)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toHaveLength(1);
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(apres);
    expect(r.copiedWordCount).toBe(12);
  });

  it("les citations de la source ne sont pas exclues", () => {
    const copy = join(s.slice(0, 12));
    const text = `${bruit(21)} ${copy} ${bruit(22)}`;
    const source = `${bruit(23)} « ${copy} » ${bruit(24)}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.copiedWordCount).toBe(12);
  });
});

describe("computeOriginality — positions sur texte aplati", () => {
  it("séparateurs \\n, \\t, espaces insécables : début au premier mot, fin au dernier", () => {
    const s = makeWords(30, 60);
    const copy = s.slice(10, 40);
    const mid = joinSeps(copy, 9);
    const pre = joinSeps(filler(31, 20), 3) + "\n\n\t";
    const text = pre + mid + " \n" + joinSeps(filler(32, 20), 4) + ".";
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toHaveLength(1);
    const p = r.passages[0];
    expect(p.start).toBe(pre.length);
    expect(p.end).toBe(pre.length + mid.length);
    expect(text.slice(p.start, p.end)).toBe(mid);
    expect(wordsOf(text.slice(p.start, p.end))).toEqual(copy);
    expect(p.wordCount).toBe(30);
  });

  it("ponctuation finale exclue du passage", () => {
    const s = makeWords(33, 40);
    const copy = join(s.slice(0, 12));
    const text = `${join(filler(34, 20))} « x » ${copy}, ! ? ${join(filler(35, 20))}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(copy);
  });

  it("emoji (paires de substituts) avant et dans le passage : positions UTF-16 exactes", () => {
    const s = makeWords(36, 60);
    const copy = s.slice(5, 35);
    // emoji entre certains mots du passage copié
    const mid = copy.map((w, i) => (i === 0 ? w : (i % 7 === 0 ? ` 😀 ${w}` : ` ${w}`))).join("");
    const pre = "😀😀 🎉 " + join(filler(37, 20)) + " 🎉🎉 ";
    const text = pre + mid + " 🎉 " + join(filler(38, 20)) + " 😀";
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s))] });
    expect(r.passages).toHaveLength(1);
    const p = r.passages[0];
    expect(p.start).toBe(pre.length);
    expect(p.end).toBe(pre.length + mid.length);
    expect(text.slice(p.start, p.end)).toBe(mid);
    expect(hasLoneSurrogate(text.slice(p.start, p.end))).toBe(false);
    expect(p.wordCount).toBe(30);
    expect(r.wordCount).toBe(20 + 30 + 20);
  });

  it("texte et mots accentués avec emoji : positions exactes", () => {
    const base = "Une rénovation énergétique réussie améliore le confort thermique des bâtiments anciens";
    const text = `🏠 Voici l’été 😀 ${join(filler(39, 15))} 🎉 ${base} 🎉 ${join(filler(40, 15))}`;
    const source = `${join(filler(41, 15))} ${base} ${join(filler(42, 15))}`;
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.passages).toHaveLength(1);
    expect(text.slice(r.passages[0].start, r.passages[0].end)).toBe(base);
    expect(r.passages[0].wordCount).toBe(11);
  });
});

describe("computeOriginality — entrées vides ou dégénérées", () => {
  it("texte vide et sources vides", () => {
    const r = computeOriginality({ text: "", sources: [] });
    expect(r).toEqual({
      score: 100,
      level: "good",
      wordCount: 0,
      copiedWordCount: 0,
      sources: [],
      sourcesCompared: 0,
      passages: [],
      repeats: [],
      failures: [],
    });
  });

  it("texte sans mot (ponctuation, emoji) avec des sources", () => {
    const r = computeOriginality({ text: "... !!! 😀 \n\t", sources: [mkSource("s1", join(makeWords(1, 20)))] });
    expect(r.wordCount).toBe(0);
    expect(r.score).toBe(100);
    expect(r.passages).toEqual([]);
  });

  it("texte vide avec sources : sourcesCompared compte les sources avec au moins un mot", () => {
    const r = computeOriginality({ text: "", sources: [mkSource("s1", join(makeWords(1, 20))), mkSource("s2", "")] });
    expect(r.sourcesCompared).toBe(1);
    expect(r.score).toBe(100);
  });

  it("source vide ou sans mot : non comptée ; source courte (< 6 mots) : ignorée mais comptée", () => {
    const text = join(makeWords(1, 50));
    const r = computeOriginality({
      text,
      sources: [mkSource("a", ""), mkSource("b", " \n 😀 ... "), mkSource("c", "trois petits mots"), mkSource("d", join(makeWords(1, 50)).split(" ").slice(0, 5).join(" "))],
    });
    expect(r.sourcesCompared).toBe(2);
    expect(r.sources).toEqual([]);
    expect(r.score).toBe(100);
  });

  it("texte de moins de 8 mots, même identique à une source : aucun passage", () => {
    const words = makeWords(1, 7);
    const r = computeOriginality({ text: join(words), sources: [mkSource("s1", join(words))] });
    expect(r.wordCount).toBe(7);
    expect(r.copiedWordCount).toBe(0);
    expect(r.score).toBe(100);
  });

  it("texte de exactement 8 mots identique à une source : score 0", () => {
    const words = makeWords(1, 8);
    const r = computeOriginality({ text: join(words), sources: [mkSource("s1", join(words))] });
    expect(r.copiedWordCount).toBe(8);
    expect(r.score).toBe(0);
  });

  it("texte dégénéré « a a a … » (80 000 mots) : pas d'exception, rapide, passages valides", () => {
    const text = "a ".repeat(80000).trim();
    const t0 = Date.now();
    const r = computeOriginality({ text, sources: [mkSource("s1", text), mkSource("s2", "a a a a a a a a a a")] });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.wordCount).toBe(80000);
    expect(Number.isInteger(r.score)).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    let fin = -1;
    for (const p of r.passages) {
      expect(p.start).toBeGreaterThanOrEqual(fin);
      fin = p.end;
      expect(text.slice(p.start, p.end)).toMatch(/^(a )*a$/);
    }
    for (const rep of r.repeats) expect(rep.occurrences).toBeGreaterThanOrEqual(2);
    expect(r.copiedWordCount).toBe(80000);
    expect(r.score).toBe(0);
  });

  it("texte dégénéré sans source : pas d'exception", () => {
    const text = "a ".repeat(80000).trim();
    const t0 = Date.now();
    const r = computeOriginality({ text, sources: [] });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.score).toBe(100);
    expect(r.copiedWordCount).toBe(0);
  });
});

describe("computeOriginality — attribution entre sources", () => {
  const t = makeWords(50, 60);

  it("chevauchement : le passage va à la source qui couvre le plus de mots", () => {
    const text = join([...filler(51, 20), ...t.slice(10, 40), ...filler(52, 20)]);
    const a = mkSource("a", join([...filler(53, 10), ...t.slice(10, 40), ...filler(54, 10)])); // 30 mots
    const b = mkSource("b", join([...filler(55, 10), ...t.slice(20, 35), ...filler(56, 10)])); // 15 mots
    const r = computeOriginality({ text, sources: [b, a] });
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].sourceId).toBe("a");
    expect(r.passages[0].wordCount).toBe(30);
    expect(r.copiedWordCount).toBe(30);
    expect(r.sources.map((s) => s.id)).toEqual(["a"]);
    expect(r.sourcesCompared).toBe(2);
  });

  it("deux sources qui se recoupent : passages disjoints, adjacents, triés par start", () => {
    const text = join([...filler(51, 20), ...t.slice(0, 40), ...filler(52, 20)]);
    const a = mkSource("a", join([...filler(53, 10), ...t.slice(0, 20), ...filler(54, 10)])); // t[0..20)
    const b = mkSource("b", join([...filler(55, 10), ...t.slice(15, 40), ...filler(56, 10)])); // t[15..40)
    const r = computeOriginality({ text, sources: [a, b] });
    expect(r.passages).toHaveLength(2);
    const [p1, p2] = r.passages;
    expect(p1.sourceId).toBe("a");
    expect(p1.wordCount).toBe(15);
    expect(p2.sourceId).toBe("b");
    expect(p2.wordCount).toBe(25);
    expect(p1.start).toBeLessThan(p2.start);
    expect(p1.end).toBeLessThanOrEqual(p2.start);
    expect(text.slice(p1.start, p1.end)).toBe(join(t.slice(0, 15)));
    expect(text.slice(p2.start, p2.end)).toBe(join(t.slice(15, 40)));
    expect(r.copiedWordCount).toBe(40);
    // sources triées par mots copiés décroissants
    expect(r.sources.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("un reliquat de moins de 8 mots est abandonné", () => {
    const text = join([...filler(51, 20), ...t.slice(0, 40), ...filler(52, 20)]);
    const a = mkSource("a", join([...filler(53, 10), ...t.slice(0, 20), ...filler(54, 10)])); // t[0..20)
    const b = mkSource("b", join([...filler(55, 10), ...t.slice(13, 40), ...filler(56, 10)])); // t[13..40) : 27 mots
    const r = computeOriginality({ text, sources: [a, b] });
    // b prend t[13..40) (27 mots) ; il reste à a t[0..13) = 13 mots (>= 8) : conservé
    expect(r.passages.map((p) => [p.sourceId, p.wordCount])).toEqual([["a", 13], ["b", 27]]);
    const c = mkSource("c", join([...filler(57, 10), ...t.slice(8, 40), ...filler(58, 10)])); // t[8..40) : 32 mots
    const r2 = computeOriginality({ text, sources: [a, c] });
    // c prend t[8..40) ; reliquat de a : t[0..8) = 8 mots : conservé (limite)
    expect(r2.passages.map((p) => [p.sourceId, p.wordCount])).toEqual([["a", 8], ["c", 32]]);
    const d = mkSource("d", join([...filler(59, 10), ...t.slice(7, 40), ...filler(60, 10)])); // t[7..40) : 33 mots
    const r3 = computeOriginality({ text, sources: [a, d] });
    // d prend t[7..40) ; reliquat de a : t[0..7) = 7 mots : abandonné
    expect(r3.passages.map((p) => [p.sourceId, p.wordCount])).toEqual([["d", 33]]);
    expect(r3.copiedWordCount).toBe(33);
  });

  it("aucun mot n'appartient à deux passages (plusieurs sources copiant le même texte)", () => {
    const text = join([...filler(51, 20), ...t.slice(0, 50), ...filler(52, 20)]);
    const sources = ["a", "b", "c", "d"].map((id, i) => mkSource(id, join([...filler(70 + i, 5), ...t.slice(0, 50), ...filler(80 + i, 5)])));
    const r = computeOriginality({ text, sources });
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].sourceId).toBe("a"); // égalité : ordre d'entrée
    expect(r.copiedWordCount).toBe(50);
    expect(r.sourcesCompared).toBe(4);
    expect(r.sources.map((s) => s.id)).toEqual(["a"]);
  });

  it("passages triés par start et non chevauchants avec plusieurs sources", () => {
    const blocs = [makeWords(90, 12), makeWords(91, 15), makeWords(92, 10)];
    const text = join([...filler(93, 10), ...blocs[0], ...filler(94, 10), ...blocs[1], ...filler(95, 10), ...blocs[2], ...filler(96, 10)]);
    const sources = [blocs[2], blocs[0], blocs[1]].map((b, i) => mkSource(`s${i}`, join([...filler(97 + i, 10), ...b, ...filler(100 + i, 10)])));
    const r = computeOriginality({ text, sources });
    expect(r.passages).toHaveLength(3);
    for (let i = 1; i < r.passages.length; i++) expect(r.passages[i].start).toBeGreaterThanOrEqual(r.passages[i - 1].end);
    expect(r.passages.map((p) => p.wordCount)).toEqual([12, 15, 10]);
    expect(r.passages.map((p) => p.sourceId)).toEqual(["s1", "s2", "s0"]);
    expect(r.copiedWordCount).toBe(37);
  });

  it("ordre des sources du rapport : mots copiés décroissants, puis ordre d'entrée", () => {
    const b1 = makeWords(110, 10);
    const b2 = makeWords(111, 10);
    const b3 = makeWords(112, 20);
    const text = join([...filler(113, 10), ...b1, ...filler(114, 10), ...b2, ...filler(115, 10), ...b3, ...filler(116, 10)]);
    const mk = (id: string, b: string[], seed: number) => mkSource(id, join([...filler(seed, 8), ...b, ...filler(seed + 1, 8)]));
    const a = mk("a", b1, 120);
    const b = mk("b", b2, 122);
    const c = mk("c", b3, 124);
    const aucune = mkSource("z", join(filler(126, 40)));
    expect(computeOriginality({ text, sources: [a, b, c, aucune] }).sources.map((s) => s.id)).toEqual(["c", "a", "b"]);
    const inv = computeOriginality({ text, sources: [aucune, c, b, a] });
    expect(inv.sources.map((s) => s.id)).toEqual(["c", "b", "a"]);
    expect(inv.sourcesCompared).toBe(4);
  });
});

describe("computeOriginality — extraits", () => {
  it("extrait = tranche exacte de la source couvrant le tronçon", () => {
    const copy = makeWords(130, 12);
    const source = join(filler(131, 20)) + "\n" + joinSeps(copy, 4) + "\n" + join(filler(132, 20));
    const text = join(filler(133, 20)) + " " + join(copy) + " " + join(filler(134, 20));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].excerpt).toBe(joinSeps(copy, 4));
    expect(source).toContain(r.passages[0].excerpt);
  });

  it("extrait borné à 300 caractères, terminé par …, issu de la source", () => {
    const copy = makeWords(135, 100);
    const source = join(filler(136, 10)) + " " + join(copy) + " " + join(filler(137, 10));
    const text = join(filler(138, 10)) + " " + join(copy) + " " + join(filler(139, 10));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    const ex = r.passages[0].excerpt;
    expect(ex.length).toBeLessThanOrEqual(300);
    expect(ex.length).toBeGreaterThanOrEqual(250);
    expect(ex.endsWith("…")).toBe(true);
    expect(source).toContain(ex.slice(0, -1));
    expect(ex.startsWith(copy[0])).toBe(true);
  });

  it.each([0, 1, 2, 3])("troncature : jamais de paire de substituts coupée (décalage %i)", (k) => {
    const copy = makeWords(140, 100);
    copy[0] = "q".repeat(3 + k);
    const avecEmoji = copy.join(" 😀 ");
    const source = join(filler(141, 10)) + " " + avecEmoji + " " + join(filler(142, 10));
    const text = join(filler(143, 10)) + " " + avecEmoji + " " + join(filler(144, 10));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    const ex = r.passages[0].excerpt;
    expect(ex.length).toBeLessThanOrEqual(300);
    expect(hasLoneSurrogate(ex)).toBe(false);
    expect(ex.endsWith("…")).toBe(true);
    expect(source).toContain(ex.slice(0, -1));
  });

  it("l'extrait n'est jamais vide et ne dépasse jamais 300 caractères", () => {
    const copy = makeWords(145, 40);
    const text = join([...filler(146, 10), ...copy, ...filler(147, 10)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(copy))] });
    for (const p of r.passages) {
      expect(p.excerpt.length).toBeGreaterThan(0);
      expect(p.excerpt.length).toBeLessThanOrEqual(300);
    }
  });
});

describe("computeOriginality — répétitions internes", () => {
  it("une entrée par suite maximale, première occurrence, occurrences comptées, note inchangée", () => {
    const rep = makeWords(150, 10);
    const [f1, f2, f3, f4] = [151, 152, 153, 154].map((s) => filler(s, 20));
    const text = join([...f1, ...rep, ...f2, ...rep, ...f3, ...rep, ...f4]);
    const r = computeOriginality({ text, sources: [] });
    const start = text.indexOf(join(rep));
    expect(r.repeats).toEqual([{ start, end: start + join(rep).length, wordCount: 10, occurrences: 3 }]);
    expect(r.wordCount).toBe(110);
    expect(r.score).toBe(100);
    expect(r.copiedWordCount).toBe(0);
    // avec une source sans rapport : même note
    const r2 = computeOriginality({ text, sources: [mkSource("s1", join(filler(155, 80)))] });
    expect(r2.score).toBe(100);
    expect(r2.repeats).toEqual(r.repeats);
  });

  it("deux suites répétées distinctes : deux entrées triées par start", () => {
    const r1 = makeWords(160, 9);
    const r2 = makeWords(161, 12);
    const f = [162, 163, 164, 165, 166].map((s) => filler(s, 15));
    const text = join([...f[0], ...r2, ...f[1], ...r1, ...f[2], ...r2, ...f[3], ...r1, ...f[4]]);
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toHaveLength(2);
    expect(r.repeats[0].start).toBeLessThan(r.repeats[1].start);
    expect(r.repeats[0]).toMatchObject({ start: text.indexOf(join(r2)), wordCount: 12, occurrences: 2 });
    expect(r.repeats[1]).toMatchObject({ start: text.indexOf(join(r1)), wordCount: 9, occurrences: 2 });
    expect(text.slice(r.repeats[0].start, r.repeats[0].end)).toBe(join(r2));
  });

  it("suite répétée de 7 mots : non rapportée", () => {
    const rep = makeWords(170, 7);
    const text = join([...filler(171, 20), ...rep, ...filler(172, 20), ...rep, ...filler(173, 20)]);
    expect(computeOriginality({ text, sources: [] }).repeats).toEqual([]);
  });

  it("suite répétée de 8 mots : rapportée", () => {
    const rep = makeWords(170, 8);
    const text = join([...filler(171, 20), ...rep, ...filler(172, 20), ...rep, ...filler(173, 20)]);
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toHaveLength(1);
    expect(r.repeats[0]).toMatchObject({ wordCount: 8, occurrences: 2 });
  });

  it("répétition entre guillemets : exclue", () => {
    const rep = makeWords(174, 12);
    const text = join(filler(175, 20)) + ` « ${join(rep)} » ` + join(filler(176, 20)) + ` « ${join(rep)} » ` + join(filler(177, 20));
    expect(computeOriginality({ text, sources: [] }).repeats).toEqual([]);
  });

  it("texte sans répétition : []", () => {
    expect(computeOriginality({ text: join(makeWords(178, 3000)), sources: [] }).repeats).toEqual([]);
  });

  it("répétitions positions UTF-16 exactes avec emoji devant", () => {
    const rep = makeWords(179, 10);
    const text = "😀🎉 " + join([...filler(180, 10), ...rep, ...filler(181, 10)]) + " 😀 " + join([...rep, ...filler(182, 10)]);
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toHaveLength(1);
    expect(text.slice(r.repeats[0].start, r.repeats[0].end)).toBe(join(rep));
    expect(r.repeats[0].start).toBe(text.indexOf(join(rep)));
  });
});

describe("computeOriginality — niveaux et seuils", () => {
  const source = makeWords(190, 200);
  const rapport = (copied: number) => {
    const text = join([...source.slice(0, copied), ...filler(191, 100 - copied)]);
    return computeOriginality({ text, sources: [mkSource("s1", join(source))] });
  };

  it.each([
    { copied: 0, score: 100, level: "good" },
    { copied: 8, score: 92, level: "good" },
    { copied: 15, score: 85, level: "good" },
    { copied: 16, score: 84, level: "watch" },
    { copied: 40, score: 60, level: "watch" },
    { copied: 41, score: 59, level: "low" },
    { copied: 100, score: 0, level: "low" },
  ])("$copied mots copiés sur 100 : score $score, niveau $level", ({ copied, score, level }) => {
    const r = rapport(copied);
    expect(r.wordCount).toBe(100);
    expect(r.copiedWordCount).toBe(copied);
    expect(r.score).toBe(score);
    expect(r.level).toBe(level);
  });
});

describe("computeOriginality — déterminisme", () => {
  it("deux appels : JSON identique ; entrées non modifiées", () => {
    const s1 = makeWords(200, 80);
    const s2 = makeWords(201, 80);
    const text = join([...filler(202, 30), ...s1.slice(0, 25), ...filler(203, 30), ...s2.slice(10, 40), ...filler(204, 30), ...s1.slice(0, 25), ...filler(205, 20)]);
    const sources = [mkSource("s1", join(s1)), mkSource("s2", join(s2)), mkSource("s3", join(filler(206, 80)))];
    const avant = JSON.stringify({ text, sources });
    const a = JSON.stringify(computeOriginality({ text, sources }));
    const b = JSON.stringify(computeOriginality({ text, sources }));
    const c = JSON.stringify(computeOriginality(JSON.parse(avant)));
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(JSON.stringify({ text, sources })).toBe(avant);
    const r = JSON.parse(a);
    expect(r.copiedWordCount).toBeGreaterThan(0);
    expect(r.repeats.length).toBe(1);
  });

  it("rapports complets cohérents : copiedWordCount = somme des passages, sources distinctes", () => {
    const s1 = makeWords(210, 80);
    const text = join([...filler(211, 30), ...s1.slice(0, 25), ...filler(212, 30)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(s1))] });
    expect(r.copiedWordCount).toBe(r.passages.reduce((n, p) => n + p.wordCount, 0));
    expect(r.passages.every((p) => r.sources.some((s) => s.id === p.sourceId))).toBe(true);
  });
});

describe("computeOriginality — règle de recouvrement (6 shingles sur 7)", () => {
  /**
   * Source dont chaque shingle (suite de 6 mots) demandé est présent à part, dans un fragment isolé entouré de mots
   * uniques : aucune diagonale commune ne dépasse 6 mots, donc aucun tronçon exact (≥ 8 mots) n'existe.
   * `present` liste les indices de shingles (0-based) reproduits.
   */
  function sourceEclatee(mots: string[], present: number[], seed: number): string[] {
    const parts: string[] = [];
    present.forEach((k, i) => {
      parts.push(...filler(seed + i, 3), ...mots.slice(k, k + 6));
    });
    parts.push(...filler(seed + 100, 3));
    return parts;
  }

  it("seule la règle de recouvrement : 6 shingles sur 7 présents (le 4e manque) => passage de 12 mots", () => {
    const mots = makeWords(300, 12);
    const text = join([...filler(301, 20), ...mots, ...filler(302, 20)]);
    const source = join(sourceEclatee(mots, [0, 1, 2, 4, 5, 6], 310));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    const start = text.indexOf(join(mots));
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]).toMatchObject({ start, end: start + join(mots).length, wordCount: 12, sourceId: "s1" });
    expect(r.copiedWordCount).toBe(12);
    expect(r.score).toBe(Math.round(100 * (1 - 12 / 52)));
  });

  it("5 shingles sur 7 présents (même avec 6 hits au total dans le texte) => aucun passage", () => {
    const mots = makeWords(300, 12);
    const loin = makeWords(320, 6); // 6e hit isolé, loin de la fenêtre
    const text = join([...filler(301, 20), ...mots, ...filler(302, 20), ...loin, ...filler(303, 20)]);
    const source = join([...sourceEclatee(mots, [0, 1, 2, 4, 5], 330), ...filler(335, 3), ...loin]);
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.passages).toEqual([]);
    expect(r.copiedWordCount).toBe(0);
    expect(r.score).toBe(100);
  });

  it("fenêtre de 7 shingles (pas 8) : 6 présents répartis sur 8 shingles => aucun passage", () => {
    const mots = makeWords(340, 13); // 8 shingles
    const text = join([...filler(341, 20), ...mots, ...filler(342, 20)]);
    const source = join(sourceEclatee(mots, [0, 1, 2, 5, 6, 7], 350)); // 3 et 4 manquent
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    expect(r.passages).toEqual([]);
    expect(r.copiedWordCount).toBe(0);
  });

  it("6 shingles présents dont le 1er manque (shingles 1 à 6, ordre inversé dans la source) => passage de 11 mots", () => {
    const mots = makeWords(360, 12);
    const text = join([...filler(361, 20), ...mots, ...filler(362, 20)]);
    const source = join(sourceEclatee(mots, [6, 5, 4, 3, 2, 1], 370));
    const r = computeOriginality({ text, sources: [mkSource("s1", source)] });
    // shingles 1 à 6 présents : couvrent les mots 1 à 11
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].wordCount).toBe(11);
    expect(r.passages[0].start).toBe(text.indexOf(join(mots.slice(1))));
  });
});

describe("computeOriginality — plafond d'occurrences par shingle", () => {
  it("plafond de 32 occurrences par shingle : un tronçon de 8 mots dont les 3 shingles sont déjà saturés n'est pas vu", () => {
    // Faux négatif documenté : chacun des 3 shingles de Y (8 mots) apparaît 33 fois isolément dans la source (fragments
    // séparés par des mots uniques), PUIS une 34e fois dans Y complet. Seules les 32 premières occurrences de chaque
    // shingle sont conservées : le tronçon exact de 8 mots (34e occurrence) est perdu, et 3 shingles présents ne
    // suffisent pas pour la règle de recouvrement. Sans plafond : un passage de 8 mots. Le test échoue donc si le
    // plafond (MAX_OCCURRENCES) est supprimé ou relevé au-dessus de 33.
    const y = makeWords(400, 8);
    const parts: string[] = [];
    for (let i = 0; i < 33; i++) {
      parts.push(...y.slice(0, 6), ...filler(500 + 3 * i, 2));
      parts.push(...y.slice(1, 7), ...filler(501 + 3 * i, 2));
      parts.push(...y.slice(2, 8), ...filler(502 + 3 * i, 2));
    }
    parts.push(...y);
    const text = join([...filler(402, 20), ...y, ...filler(403, 20)]);
    const t0 = Date.now();
    const r = computeOriginality({ text, sources: [mkSource("s1", join(parts))] });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.passages).toEqual([]);
    expect(r.copiedWordCount).toBe(0);
    // Contrôle : sans saturation (même Y dans une source qui ne le répète pas 33 fois), le tronçon est bien détecté.
    const ctrl = computeOriginality({ text, sources: [mkSource("s2", join([...filler(404, 5), ...y]))] });
    expect(ctrl.passages).toHaveLength(1);
    expect(ctrl.passages[0].wordCount).toBe(8);
  });

  it("une suite copiée présente 40 fois dans la même source : résultat correct et borné", () => {
    const copy = makeWords(410, 30);
    const parts: string[] = [];
    for (let i = 0; i < 40; i++) parts.push(...copy, ...filler(600 + i, 3));
    const text = join([...filler(411, 20), ...copy, ...filler(412, 20)]);
    const r = computeOriginality({ text, sources: [mkSource("s1", join(parts))] });
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]).toMatchObject({ wordCount: 30, start: text.indexOf(join(copy)) });
    expect(r.copiedWordCount).toBe(30);
  });
});

describe("computeOriginality — répétitions : copies collées et périodes", () => {
  const P = makeWords(700, 60);
  const sepWord = makeWords(701, 1)[0];

  it("P P P : une entrée de 60 mots, 3 occurrences, positions de la première", () => {
    const r = computeOriginality({ text: join([...P, ...P, ...P]), sources: [] });
    expect(r.repeats).toEqual([{ start: 0, end: join(P).length, wordCount: 60, occurrences: 3 }]);
    expect(r.score).toBe(100);
    expect(r.copiedWordCount).toBe(0);
    expect(r.wordCount).toBe(180);
  });

  it("P x5 : une seule entrée de 60 mots (pas de bloc de 120 mots), 5 occurrences", () => {
    const r = computeOriginality({ text: join([...P, ...P, ...P, ...P, ...P]), sources: [] });
    expect(r.repeats).toEqual([{ start: 0, end: join(P).length, wordCount: 60, occurrences: 5 }]);
    expect(r.score).toBe(100);
  });

  it("P n P n P : une entrée P de 60 mots, 3 occurrences", () => {
    const text = join([...P, sepWord, ...P, sepWord, ...P]);
    const r = computeOriginality({ text, sources: [] });
    // Le motif P compte ses 3 occurrences ; le bloc plus long « P n » (2 occurrences) est lui aussi une suite
    // répétée distincte et peut être rapporté à côté, rien d'autre.
    expect(r.repeats).toContainEqual({ start: 0, end: join(P).length, wordCount: 60, occurrences: 3 });
    expect(r.repeats.filter((x) => x.wordCount !== 60)).toEqual(
      r.repeats.filter((x) => x.wordCount === 61 && x.occurrences === 2),
    );
    expect(r.repeats.length).toBeLessThanOrEqual(2);
    expect(r.score).toBe(100);
  });

  it("sous-suite d'une répétition plus longue : seules les deux suites de 11 mots sont rapportées", () => {
    // V (10 mots) apparaît dans « a V » (×2) et dans « V c » (×2) ; le tronçon V seul (10 mots) relie « a V » à « V c »
    // mais toutes ses occurrences sont contenues dans des répétitions plus longues : il n'est pas rapporté à part.
    const [a, c] = makeWords(710, 2);
    const V = makeWords(711, 10);
    const sep = (k: number) => filler(720 + k, 12);
    const aV = [a, ...V];
    const Vc = [...V, c];
    const text = join([...sep(0), ...aV, ...sep(1), ...aV, ...sep(2), ...Vc, ...sep(3), ...Vc, ...sep(4)]);
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toHaveLength(2);
    expect(r.repeats.map((x) => [x.wordCount, x.occurrences])).toEqual([
      [11, 2],
      [11, 2],
    ]);
    expect(text.slice(r.repeats[0].start, r.repeats[0].end)).toBe(join(aV));
    expect(text.slice(r.repeats[1].start, r.repeats[1].end)).toBe(join(Vc));
  });

  it("occurrences comptées sans chevauchement : un motif de 10 mots dans une zone de période 5 (positions 0, 5, 10) compte 2, pas 3", () => {
    const cycle = makeWords(730, 5);
    const zone = [...cycle, ...cycle, ...cycle, ...cycle]; // 20 mots : motif de 10 mots en 0, 5 et 10
    const text = join([...filler(731, 10), ...zone, ...filler(732, 10)]);
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toHaveLength(1);
    expect(r.repeats[0].wordCount).toBe(10);
    expect(r.repeats[0].occurrences).toBe(2);
    expect(text.slice(r.repeats[0].start, r.repeats[0].end)).toBe(join([...cycle, ...cycle]));
  });

  it("P P P précédé d'un préambule : positions de la première occurrence", () => {
    const pre = join(filler(702, 15));
    const text = `${pre} ${join([...P, ...P, ...P])}`;
    const r = computeOriginality({ text, sources: [] });
    expect(r.repeats).toEqual([{ start: pre.length + 1, end: pre.length + 1 + join(P).length, wordCount: 60, occurrences: 3 }]);
  });
});

describe("computeOriginality — cas repris de l'ancien test interne", () => {
  it("phrase accentuée avec ponctuation : positions, extrait et note exacts", () => {
    const base = "Le chat dort sur le canapé du salon depuis ce matin";
    const text = `Intro libre ici. ${base}, tranquille. Conclusion autre chose maintenant.`;
    const r = computeOriginality({ text, sources: [mkSource("s1", `xx ${base} yy`)] });
    const start = text.indexOf(base);
    expect(r.wordCount).toBe(3 + 11 + 1 + 4);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0]).toMatchObject({ start, end: start + base.length, wordCount: 11, excerpt: base });
    expect(r.copiedWordCount).toBe(11);
    expect(r.score).toBe(Math.round(100 * (1 - 11 / 19)));
  });

  it("citation de 10 mots recopiée d'une source : aucun passage, score 100, mots comptés", () => {
    const base = "un deux trois quatre cinq six sept huit neuf dix";
    const r = computeOriginality({ text: `« ${base} » fin`, sources: [mkSource("s1", base)] });
    expect(r.passages).toEqual([]);
    expect(r.wordCount).toBe(11);
    expect(r.score).toBe(100);
  });

  it("répétition de 10 mots dans un texte court : une entrée, 2 occurrences", () => {
    const para = "alpha bravo charlie delta echo foxtrot golf hotel india juliet";
    const r = computeOriginality({ text: `${para} milieu un deux ${para} fin`, sources: [] });
    expect(r.repeats).toEqual([{ start: 0, end: para.length, wordCount: 10, occurrences: 2 }]);
  });

  it("texte dégénéré « a a a » avec une source de 30 000 mots : borné à 3 s, tout copié", () => {
    const t0 = performance.now();
    const r = computeOriginality({ text: "a ".repeat(80000), sources: [mkSource("s", "a ".repeat(30000))] });
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(r.wordCount).toBe(80000);
    expect(r.copiedWordCount).toBe(80000);
    expect(r.score).toBe(0);
  });
});
