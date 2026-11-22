import { describe, expect, it } from "vitest";
import type { WordPressPublishStateDto } from "@/lib/seo/wordpress/types";
import {
  credentialsRequired,
  formatTestAt,
  initialDialogState,
  isHttpUrl,
  planTest,
  publishButtonLabel,
  validateConnectionForm,
} from "./wordpress-logic";

const none = { configured: false, siteUrl: null };
const saved = { configured: true, siteUrl: "https://x.fr" };
const vals = (o: Partial<Record<"siteUrl" | "username" | "appPassword" | "categoryId", string>> = {}) => ({
  siteUrl: "https://x.fr",
  username: "",
  appPassword: "",
  categoryId: "",
  ...o,
});

describe("validateConnectionForm", () => {
  it("première configuration : identifiants obligatoires", () => {
    const r = validateConnectionForm(none, vals());
    expect(r.ok).toBe(false);
    expect(r.errors.username).toBeTruthy();
    expect(r.errors.appPassword).toBeTruthy();
  });
  it("adresse invalide ou vide", () => {
    expect(validateConnectionForm(none, vals({ siteUrl: "" })).errors.siteUrl).toBeTruthy();
    expect(validateConnectionForm(none, vals({ siteUrl: "x.fr" })).errors.siteUrl).toBe("L'adresse doit commencer par https:// (ou http:// pour un test en local).");
  });
  it("connexion existante, même adresse : identifiants facultatifs", () => {
    const r = validateConnectionForm(saved, vals({ categoryId: "4" }));
    expect(r.ok).toBe(true);
    expect(r.input).toEqual({ siteUrl: "https://x.fr", defaultCategoryId: 4 });
  });
  it("adresse modifiée : mot de passe obligatoire", () => {
    expect(credentialsRequired(saved, "https://x.fr/")).toBe(false);
    expect(credentialsRequired(saved, "https://y.fr")).toBe(true);
    expect(validateConnectionForm(saved, vals({ siteUrl: "https://y.fr" })).ok).toBe(false);
  });
  it("utilisateur sans mot de passe : refusé ; les deux : envoyés", () => {
    expect(validateConnectionForm(saved, vals({ username: "u" })).errors.appPassword).toBeTruthy();
    const r = validateConnectionForm(saved, vals({ username: " u ", appPassword: "pw" }));
    expect(r.input).toMatchObject({ username: "u", appPassword: "pw", defaultCategoryId: null });
  });
});

describe("planTest", () => {
  it("valeurs saisies si les trois champs sont remplis", () => {
    expect(planTest(saved, vals({ username: "u", appPassword: "p" })).kind).toBe("typed");
  });
  it("connexion enregistrée sinon ; rien si non configurée", () => {
    expect(planTest(saved, vals()).kind).toBe("saved");
    expect(planTest(none, vals()).kind).toBe("none");
  });
});

describe("divers", () => {
  const state: WordPressPublishStateDto = {
    configured: true,
    canSend: true,
    reason: null,
    previous: null,
    defaultCategoryId: 7,
    suggestedTitle: "T",
    suggestedExcerpt: "x".repeat(400),
  };
  it("état initial du dialogue", () => {
    const s = initialDialogState(state);
    expect(s.excerpt).toHaveLength(300);
    expect(s.categoryIds).toEqual([7]);
    const u = initialDialogState({ ...state, previous: { postId: 1, editUrl: null, status: "draft", sentAt: null } });
    expect(u.categoryIds).toEqual([]);
    expect(publishButtonLabel(state)).toBe("Envoyer vers WordPress");
    expect(publishButtonLabel({ previous: { postId: 1, editUrl: null, status: null, sentAt: null } })).toBe(
      "Mettre à jour dans WordPress",
    );
  });
  it("isHttpUrl refuse javascript:", () => {
    expect(isHttpUrl("https://a.fr")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
  });
  it("formatTestAt", () => {
    expect(formatTestAt(null)).toBe("jamais testée");
    expect(formatTestAt("2026-10-24T14:05:00Z")).toMatch(/^testée le 24 octobre 2026/);
  });
});
