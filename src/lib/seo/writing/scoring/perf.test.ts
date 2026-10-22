/**
 * Tests de performance des notes en direct : un document de 3 000 mots doit se noter assez vite pour tenir à
 * chaque frappe. Le document est généré de façon déterministe (générateur à graine fixe, aucun hasard).
 * Les seuils laissent de la marge pour une machine chargée ; les durées mesurées sont affichées.
 */
import { describe, expect, it } from "vitest";
import type { BriefTopic, ContentBrief } from "../types";
import { countWords } from "../types";
import { createContentScorer } from "./index";
import type { ScoreContentInput } from "./index";

/* -------------------------------------------------------------------------- */
/* Générateur déterministe                                                     */
/* -------------------------------------------------------------------------- */

/** Générateur congruentiel (mulberry32) : même suite pour la même graine. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const THEMES = [
  { id: "garanties", label: "Garanties", terms: ["garanties", "frais médicaux", "hospitalisation", "responsabilité civile", "bagages", "plafond", "contrat", "couverture", "dommages", "soins dentaires", "accident", "indemnisation"] },
  { id: "annulation", label: "Annulation", terms: ["annulation", "remboursement", "motif d'annulation", "maladie", "justificatifs", "sinistre", "déclaration", "décès", "licenciement", "billet", "délai", "report"] },
  { id: "assistance", label: "Assistance", terms: ["assistance", "rapatriement", "plateforme d'assistance", "médecin conseil", "transfert", "hôpital", "urgence", "téléphone", "interprète", "retour", "avance", "évacuation"] },
  { id: "prix", label: "Prix", terms: ["prix", "tarif", "cotisation", "devis", "comparateur", "budget", "réduction", "formule", "durée", "destination", "âge", "offre"] },
  { id: "exclusions", label: "Exclusions", terms: ["exclusion", "franchise", "maladie préexistante", "sports extrêmes", "guerre", "alcool", "faute", "limite", "carence", "refus", "clause", "restriction"] },
  { id: "formalites", label: "Formalités", terms: ["visa", "passeport", "attestation", "carte européenne", "vaccin", "douane", "frontière", "autorisation", "formulaire", "ambassade", "document", "validité"] },
  { id: "bagages", label: "Bagages", terms: ["valise", "vol", "perte", "retard", "objets de valeur", "ordinateur", "caméra", "consigne", "compagnie aérienne", "réclamation", "preuve", "facture"] },
  { id: "sante", label: "Santé", terms: ["médecin", "ordonnance", "médicament", "traitement", "consultation", "pharmacie", "allergie", "diabète", "grossesse", "vaccination", "assurance maladie", "mutuelle"] },
  { id: "sejour", label: "Séjour", terms: ["hébergement", "hôtel", "location", "croisière", "randonnée", "ski", "plongée", "excursion", "guide", "météo", "saison", "itinéraire"] },
  { id: "famille", label: "Famille", terms: ["enfant", "famille", "mineur", "poussette", "garde", "adolescent", "grands-parents", "couple", "groupe", "étudiant", "senior", "voyageur"] },
  { id: "litiges", label: "Litiges", terms: ["litige", "médiateur", "réclamation écrite", "recours", "tribunal", "délai de prescription", "expertise", "arbitrage", "courrier", "accusé de réception", "avocat", "preuve écrite"] },
  { id: "conseils", label: "Conseils", terms: ["conseil", "précaution", "vérification", "comparaison", "lecture", "conditions générales", "notice", "question", "courtier", "agent", "avis", "expérience"] },
];

function topicOf(theme: (typeof THEMES)[number], index: number): BriefTopic {
  return { id: theme.id, label: theme.label, terms: theme.terms, urls: [`https://concurrent.example/${theme.id}`], pageCount: 10 - (index % 8) };
}

const PERF_BRIEF: ContentBrief = {
  keyword: "assurance voyage",
  wordCount: { min: 2500, target: 3000, max: 3600 },
  terms: THEMES.flatMap((t, i) => t.terms.slice(0, 4).map((term, j) => ({ term, weight: ((i + j) % 10) / 10, occurrences: 1 + (j % 3) }))),
  questions: ["Quelle assurance voyage choisir ?"],
  outline: [{ level: 2, title: "Les garanties" }],
  readability: { index: 55, level: "fairly_hard" },
  topics: THEMES.map(topicOf),
  tone: 4,
  sources: [{ url: "https://concurrent.example/a", title: "Page A", wordCount: 2800, readAt: "2026-10-01T10:00:00Z" }],
};

/** Modèles de phrases ; `{a}`, `{b}` et `{n}` sont remplacés par deux termes d'un thème et un numéro unique. */
const SENTENCES = [
  "Dans le dossier numéro {n}, le voyageur compare {a} et {b} avant de signer son contrat d'assurance voyage.",
  "Il convient de vérifier que {a} figure bien dans les conditions, car {b} varie fortement d'un assureur à l'autre (cas {n}).",
  "Pour la situation {n}, lisez attentivement la notice : {a} y est décrit en détail, alors que {b} reste parfois imprécis.",
  "Quand un incident survient, la déclaration doit mentionner {a}, et l'assureur examine ensuite {b} avant de répondre au client {n}.",
  "Beaucoup de familles ignorent que {a} dépend du pays visité, ce qui explique pourquoi {b} mérite un examen minutieux (dossier {n}).",
  "L'exemple {n} montre qu'un voyageur prudent anticipe {a} et garde une copie de {b} pendant tout son séjour à l'étranger.",
  "Selon les conseillers, {a} représente un critère décisif, tandis que {b} joue un rôle secondaire dans le choix final du contrat {n}.",
  "Attention : dans le cas {n}, {a} n'était pas prévu, et {b} a dû être réglé directement sur place par la famille.",
];

function sentence(random: () => number, number: number): string {
  const template = SENTENCES[Math.floor(random() * SENTENCES.length)];
  const theme = THEMES[Math.floor(random() * THEMES.length)];
  const a = theme.terms[Math.floor(random() * theme.terms.length)];
  const b = theme.terms[Math.floor(random() * theme.terms.length)];
  return template.replace("{a}", a).replace("{b}", b).replace("{n}", String(number));
}

/** Document d'au moins `minWords` mots : titres h2 et h3, paragraphes, listes (50 à 60 paragraphes pour 3 000 mots). */
function buildDocument(minWords: number, seed = 42): { html: string; paragraphs: string[] } {
  const random = seeded(seed);
  const parts: string[] = ["<h1>Assurance voyage : le guide complet</h1>"];
  const paragraphs: string[] = [];
  let counter = 1;
  let words = 5;
  let block = 0;
  const sentencesPerParagraph = 2;
  while (words < minWords) {
    if (block % 8 === 0) parts.push(`<h2>Partie ${block / 8 + 1} : ${THEMES[(block / 8) % THEMES.length].label}</h2>`);
    else if (block % 8 === 4) parts.push(`<h3>Point ${block} : ${THEMES[block % THEMES.length].terms[0]}</h3>`);
    if (block % 10 === 6) {
      const items = Array.from({ length: 3 }, () => `<li><p>${sentence(random, counter++)}</p></li>`);
      parts.push(`<ul>${items.join("")}</ul>`);
      words += items.reduce((sum, item) => sum + countWords(item.replace(/<[^>]+>/g, " ")), 0);
    } else {
      const text = Array.from({ length: sentencesPerParagraph + (block % 2) }, () => sentence(random, counter++)).join(" ");
      paragraphs.push(text);
      parts.push(`<p>${text}</p>`);
      words += countWords(text);
    }
    block += 1;
  }
  return { html: parts.join("\n"), paragraphs };
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function measure(action: () => unknown): number {
  const start = performance.now();
  action();
  return performance.now() - start;
}

function inputOf(html: string): ScoreContentInput {
  return { html, brief: PERF_BRIEF, title: "Assurance voyage : le guide complet pour partir serein", siteDomain: "exemple.fr" };
}

/** Un tour de chauffe (compilation du moteur, JIT) avec un autre document, sans toucher au scoreur mesuré. */
function warmUp(): void {
  const doc = buildDocument(1500, 7);
  createContentScorer().analyze(inputOf(doc.html));
}

/* -------------------------------------------------------------------------- */
/* Mesures                                                                     */
/* -------------------------------------------------------------------------- */

describe("performance des notes en direct", () => {
  const doc = buildDocument(3000);
  const wordCount = countWords(doc.html.replace(/<[^>]+>/g, " "));

  it("le document généré est déterministe et fait environ 3 000 mots", () => {
    expect(buildDocument(3000).html).toBe(doc.html);
    expect(wordCount).toBeGreaterThanOrEqual(3000);
    expect(wordCount).toBeLessThan(3300);
    expect(doc.paragraphs.length).toBeGreaterThanOrEqual(50);
    expect(doc.paragraphs.length).toBeLessThanOrEqual(60);
    expect(PERF_BRIEF.topics).toHaveLength(12);
    for (const t of PERF_BRIEF.topics) expect(t.terms).toHaveLength(12);
  });

  it("(a) analyse à froid de 3 000 mots sous 500 ms (marge de charge)", () => {
    warmUp();
    warmUp();
    const durations = Array.from({ length: 3 }, () => measure(() => createContentScorer().analyze(inputOf(doc.html))));
    const best = Math.min(...durations);
    console.info(`[perf] analyse à froid, ${wordCount} mots : ${durations.map((d) => d.toFixed(1)).join(" / ")} ms (meilleure ${best.toFixed(1)} ms)`);
    // Le test mesure une analyse à froid avec un scoreur neuf ; on retient la meilleure des trois pour écarter le bruit.
    expect(best).toBeLessThan(500); // 30 à 50 ms au repos ; marge pour la suite complète en parallèle
  });

  it("(b) frappe simulée : 30 modifications d'un caractère au milieu, médiane < 30 ms et maximum < 100 ms", () => {
    warmUp();
    const scorer = createContentScorer();
    scorer.analyze(inputOf(doc.html));
    // Un tour de frappe de chauffe, hors mesure.
    const middleIndex = doc.paragraphs.length >> 1;
    const middle = doc.paragraphs[middleIndex];
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const edit = (i: number): string => {
      const position = Math.floor(middle.length / 2);
      const edited = `${middle.slice(0, position)}${letters[i % letters.length]}${middle.slice(position + 1)}`;
      return doc.html.replace(`<p>${middle}</p>`, `<p>${edited}</p>`);
    };
    scorer.analyze(inputOf(edit(100)));
    const durations: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      const html = edit(i);
      expect(html).not.toBe(doc.html);
      durations.push(measure(() => scorer.analyze(inputOf(html))));
    }
    const med = median(durations);
    const max = Math.max(...durations);
    console.info(`[perf] frappe, 30 modifications : médiane ${med.toFixed(1)} ms, maximum ${max.toFixed(1)} ms`);
    expect(med).toBeLessThan(30);
    expect(max).toBeLessThan(100);
  });

  it("(b bis) la frappe à chaud donne le même résultat qu'un calcul à froid", () => {
    const scorer = createContentScorer();
    scorer.analyze(inputOf(doc.html));
    const middle = doc.paragraphs[doc.paragraphs.length >> 1];
    const html = doc.html.replace(`<p>${middle}</p>`, `<p>${middle.slice(0, 40)}X${middle.slice(41)}</p>`);
    expect(html).not.toBe(doc.html);
    expect(scorer.analyze(inputOf(html))).toEqual(createContentScorer().analyze(inputOf(html)));
  });

  it("(c) même brief, le texte passe de 3 000 à 3 010 mots", () => {
    warmUp();
    const scorer = createContentScorer();
    const before = scorer.analyze(inputOf(doc.html));
    const extra = "Dix mots ajoutés ici pour allonger légèrement le document actuel.";
    expect(countWords(extra)).toBe(10);
    const longer = `${doc.html}\n<p>${extra}</p>`;
    const duration = measure(() => scorer.analyze(inputOf(longer)));
    const after = scorer.analyze(inputOf(longer));
    console.info(`[perf] 3 000 → 3 010 mots : ${duration.toFixed(1)} ms`);
    expect(after.details.stats.wordCount).toBe(before.details.stats.wordCount + 10);
    expect(duration).toBeLessThan(100);
    expect(after).toEqual(createContentScorer().analyze(inputOf(longer)));
  });

  it("(d) 10 000 mots à froid sous 2 s (marge de charge)", () => {
    warmUp();
    const big = buildDocument(10000, 99);
    const words = countWords(big.html.replace(/<[^>]+>/g, " "));
    expect(words).toBeGreaterThanOrEqual(10000);
    const durations = Array.from({ length: 3 }, () => measure(() => createContentScorer().analyze(inputOf(big.html))));
    const best = Math.min(...durations);
    console.info(`[perf] analyse à froid, ${words} mots : ${durations.map((d) => d.toFixed(1)).join(" / ")} ms (meilleure ${best.toFixed(1)} ms)`);
    expect(best).toBeLessThan(2000); // 100 ms au repos ; marge pour la suite complète en parallèle
  });

  it("un appel répété sans changement est quasi instantané", () => {
    const scorer = createContentScorer();
    scorer.analyze(inputOf(doc.html));
    const duration = measure(() => scorer.analyze(inputOf(doc.html)));
    console.info(`[perf] appel répété identique : ${duration.toFixed(2)} ms`);
    expect(duration).toBeLessThan(10);
  });
});
