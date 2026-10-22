import { describe, expect, it } from "vitest";
import { topicColorIndex } from "@/lib/seo/writing/scoring";
import { NEUTRAL_TOPIC_COLOR, TOPIC_COLORS, TOPIC_COLOR_COUNT, topicColorByIndex, topicColorFor } from "./topic-colors";

const topics = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}` }));

describe("TOPIC_COLORS", () => {
  it("huit couleurs de sujets plus une couleur neutre, toutes distinctes", () => {
    expect(TOPIC_COLOR_COUNT).toBe(8);
    expect(TOPIC_COLORS).toHaveLength(9);
    expect(new Set(TOPIC_COLORS.map((c) => c.swatch)).size).toBe(9);
    expect(new Set(TOPIC_COLORS.map((c) => c.label)).size).toBe(9);
  });
  it("pastille en hexadécimal, surlignage translucide de même teinte", () => {
    for (const c of TOPIC_COLORS) {
      expect(c.swatch).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.highlight).toMatch(/^rgba\(\d+, \d+, \d+, 0\.28\)$/);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.swatch.slice(i, i + 2), 16));
      expect(c.highlight).toBe(`rgba(${r}, ${g}, ${b}, 0.28)`);
    }
  });
});

describe("topicColorFor", () => {
  it("couleur du rang du sujet", () => {
    expect(topicColorFor(topics, "s0")).toBe(TOPIC_COLORS[0]);
    expect(topicColorFor(topics, "s7")).toBe(TOPIC_COLORS[7]);
  });
  it("repart au début après huit sujets", () => {
    expect(topicColorFor(topics, "s8")).toBe(TOPIC_COLORS[0]);
    expect(topicColorFor(topics, "s9")).toBe(TOPIC_COLORS[1]);
  });
  it("neutre pour un identifiant nul ou inconnu, ou une liste vide", () => {
    expect(topicColorFor(topics, null)).toBe(NEUTRAL_TOPIC_COLOR);
    expect(topicColorFor(topics, "inconnu")).toBe(NEUTRAL_TOPIC_COLOR);
    expect(topicColorFor([], "s0")).toBe(NEUTRAL_TOPIC_COLOR);
  });
});

describe("cohérence avec le moteur de notes", () => {
  it("la couleur d'un sujet est celle du rang donné par le moteur, pour la légende comme pour le surlignage", () => {
    const ids = topics.map((t) => t.id);
    for (const id of [...ids, "inconnu", null]) {
      const index = topicColorIndex(ids, id, TOPIC_COLOR_COUNT);
      expect(topicColorFor(topics, id)).toBe(topicColorByIndex(index));
    }
  });
  it("topicColorByIndex : rang inconnu, négatif ou hors palette = couleur neutre", () => {
    expect(topicColorByIndex(0)).toBe(TOPIC_COLORS[0]);
    expect(topicColorByIndex(7)).toBe(TOPIC_COLORS[7]);
    for (const bad of [-1, 8, 99, 1.5, Number.NaN]) expect(topicColorByIndex(bad)).toBe(NEUTRAL_TOPIC_COLOR);
  });
});
