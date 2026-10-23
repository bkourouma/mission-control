import { describe, expect, it, vi } from "vitest";
import type { IdeaCandidate } from "@/lib/seo/actions/idea-candidate";

// La logique pure ne touche pas la base : on neutralise le client Prisma.
vi.mock("@/lib/db", () => ({ prisma: {} }));

const { sanitizeCandidate, selectCandidates, MAX_CANDIDATES_PER_SITE } = await import("@/lib/seo/actions/refresh");

const cand = (over: Partial<IdeaCandidate> = {}): IdeaCandidate => ({
  type: "technical",
  source: "audit",
  rule: "titre-manquant",
  subject: "https://exemple.com/a",
  page: "https://exemple.com/a",
  keyword: null,
  title: "Ajouter un titre",
  rationale: { n: 1 },
  priority: "medium",
  ...over,
});

describe("sanitizeCandidate", () => {
  it("accepte une candidate valide et normalise les champs vides", () => {
    const c = sanitizeCandidate(cand({ page: "", title: "  Ajouter   un titre  " }));
    expect(c).toMatchObject({ page: null, keyword: null, title: "Ajouter un titre" });
  });

  it("rejette type, source ou priorité inconnus, titre vide, règle ou objet vides", () => {
    expect(sanitizeCandidate(cand({ type: "x" as never }))).toBeNull();
    expect(sanitizeCandidate(cand({ source: "x" as never }))).toBeNull();
    expect(sanitizeCandidate(cand({ priority: "urgent" as never }))).toBeNull();
    expect(sanitizeCandidate(cand({ title: "   " }))).toBeNull();
    expect(sanitizeCandidate(cand({ rule: " " }))).toBeNull();
    expect(sanitizeCandidate(cand({ subject: "" }))).toBeNull();
    expect(sanitizeCandidate(null)).toBeNull();
    expect(sanitizeCandidate("texte")).toBeNull();
  });

  it("borne le titre à 200 caractères", () => {
    expect(sanitizeCandidate(cand({ title: "a".repeat(300) }))!.title).toHaveLength(200);
  });
});

describe("selectCandidates", () => {
  it("trie par priorité décroissante et garde la première sur une clé en double", () => {
    const out = selectCandidates("s1", [
      cand({ subject: "b", priority: "low", title: "B bas" }),
      cand({ subject: "a", priority: "medium", title: "A moyen" }),
      cand({ subject: "a", priority: "high", title: "A haut" }),
    ]);
    expect(out.map((e) => e.c.title)).toEqual(["A haut", "B bas"]);
  });

  it("traite deux sujets qui ne diffèrent que par la casse comme un doublon", () => {
    const out = selectCandidates("s1", [cand({ subject: "ABC" }), cand({ subject: "abc" })]);
    expect(out).toHaveLength(1);
  });

  it("plafonne à 200 candidates en gardant les plus prioritaires", () => {
    const many = Array.from({ length: 250 }, (_, i) => cand({ subject: `p${i}`, priority: i >= 240 ? "high" : "low" }));
    const out = selectCandidates("s1", many);
    expect(out).toHaveLength(MAX_CANDIDATES_PER_SITE);
    expect(out.slice(0, 10).every((e) => e.c.priority === "high")).toBe(true);
  });
});
