import { describe, expect, it } from "vitest";
import {
  canSubmit,
  describeSeoFields,
  describeSlug,
  describeStatus,
  describeStructuredData,
  formatSentAt,
  parseNewTagsInput,
  publishErrorHint,
  toggleId,
} from "./publish-logic";

describe("parseNewTagsInput", () => {
  it("sépare, nettoie et dédoublonne", () => {
    expect(parseNewTagsInput("SEO, seo ,\n Blog;  Web   design ,,")).toEqual(["SEO", "Blog", "Web design"]);
  });
  it("plafonne à 10 et gère le vide", () => {
    expect(parseNewTagsInput(Array.from({ length: 30 }, (_, i) => `t${i}`).join(","))).toHaveLength(10);
    expect(parseNewTagsInput("  , \n ")).toEqual([]);
    expect(parseNewTagsInput(undefined as unknown as string)).toEqual([]);
  });
});

describe("toggleId", () => {
  it("ajoute puis retire sans muter", () => {
    const a = [1, 2];
    expect(toggleId(a, 3)).toEqual([1, 2, 3]);
    expect(toggleId(a, 2)).toEqual([1]);
    expect(a).toEqual([1, 2]);
  });
});

describe("canSubmit", () => {
  const ready = { configured: true, canSend: true, busy: false };
  it("autorise quand tout est prêt", () => {
    expect(canSubmit(ready)).toEqual({ ok: true, reason: null });
  });
  it("refuse avec une raison", () => {
    expect(canSubmit({ ...ready, busy: true }).ok).toBe(false);
    expect(canSubmit({ ...ready, configured: false }).reason).toContain("réglages");
    expect(canSubmit({ ...ready, canSend: false, reason: "Texte non validé." }).reason).toBe("Texte non validé.");
    expect(canSubmit({ ...ready, canSend: false, reason: " " }).reason).toBeTruthy();
    expect(canSubmit({ ...ready, saved: false }).ok).toBe(false);
  });
});

describe("describeStatus", () => {
  it("traduit les statuts", () => {
    expect(describeStatus("draft")).toBe("Brouillon");
    expect(describeStatus("pending")).toBe("En attente de relecture");
    expect(describeStatus("publish")).toBe("Publié");
    expect(describeStatus("future")).toBe("Planifié");
    expect(describeStatus("private")).toBe("Privé");
    expect(describeStatus("trash")).toBe("Corbeille");
    expect(describeStatus("autre")).toBe("Statut inconnu");
    expect(describeStatus(null)).toBe("Statut inconnu");
  });
});

describe("formatSentAt", () => {
  const tz = { timeZone: "Africa/Abidjan" };
  it("formate en français dans un fuseau fixe", () => {
    expect(formatSentAt("2026-10-24T14:05:00Z", undefined, tz)).toBe("envoyé le 24 octobre 2026 à 14 h 05");
    expect(formatSentAt("2026-02-01T09:07:00Z", undefined, tz)).toBe("envoyé le 1er février 2026 à 9 h 07");
    expect(formatSentAt("2026-10-24T23:30:00Z", undefined, { timeZone: "Europe/Paris" })).toBe("envoyé le 25 octobre 2026 à 1 h 30");
  });
  it("dit aujourd'hui le même jour", () => {
    expect(formatSentAt("2026-10-24T14:05:00Z", new Date("2026-10-24T18:00:00Z"), tz)).toBe("envoyé aujourd'hui à 14 h 05");
  });
  it("gère null et date invalide", () => {
    expect(formatSentAt(null)).toBe("jamais envoyé");
    expect(formatSentAt("pas une date")).toBe("date d'envoi inconnue");
  });
});

describe("publishErrorHint", () => {
  it("renvoie un conseil par code", () => {
    expect(publishErrorHint("POST_GONE")).toContain("Envoyer comme nouvel article");
    expect(publishErrorHint("ALREADY_LIVE")).toBeTruthy();
    expect(publishErrorHint("UNAUTHORIZED")).toBeTruthy();
  });
  it("renvoie null pour un code absent ou inconnu", () => {
    expect(publishErrorHint(undefined)).toBeNull();
    expect(publishErrorHint("CODE_INCONNU")).toBeNull();
    expect(publishErrorHint("toString")).toBeNull();
  });
});

describe("canSubmit : texte non enregistré", () => {
  it("bloque l'envoi tant que les modifications ne sont pas enregistrées", async () => {
    const { canSubmit } = await import("./publish-logic");
    expect(canSubmit({ configured: true, canSend: true, busy: false, saved: false })).toMatchObject({ ok: false });
    expect(canSubmit({ configured: true, canSend: true, busy: false, saved: true })).toMatchObject({ ok: true });
  });
});

describe("messages sur les champs SEO, les données structurées et le slug", () => {
  it("accepté : message de réussite avec le nom de l'extension", () => {
    expect(describeSeoFields({ plugin: "yoast", status: "accepted", message: "" })).toEqual({
      tone: "ok",
      text: "Le titre SEO et la méta-description ont été transmis à Yoast SEO.",
    });
    expect(describeSeoFields({ plugin: "rank_math", status: "accepted", message: "" })?.text).toContain("Rank Math");
  });
  it("refusé ou en erreur : invite à les renseigner dans WordPress", () => {
    const refused = describeSeoFields({ plugin: "rank_math", status: "refused", message: "" });
    expect(refused?.tone).toBe("warn");
    expect(refused?.text).toContain("renseignez-les dans WordPress");
    expect(describeSeoFields({ plugin: "yoast", status: "error", message: "" })?.text).toContain("renseignez-les dans WordPress");
  });
  it("aucune extension détectée : information ; rien à transmettre ou absent : aucun message", () => {
    expect(describeSeoFields({ plugin: null, status: "not_detected", message: "" })).toMatchObject({ tone: "info" });
    expect(describeSeoFields({ plugin: null, status: "not_detected", message: "" })?.text).toContain("Aucune extension");
    expect(describeSeoFields({ plugin: null, status: "nothing_to_send", message: "" })).toBeNull();
    expect(describeSeoFields({ plugin: null, status: "not_requested", message: "" })).toBeNull();
    expect(describeSeoFields(undefined)).toBeNull();
  });
  it("données structurées : rien si non demandées, avertissement si ajoutées, mention si absentes", () => {
    expect(describeStructuredData(false, false)).toBeNull();
    expect(describeStructuredData(true, true)).toContain("vérifiez l'article après l'envoi");
    expect(describeStructuredData(true, false)).toContain("n'ont pas été ajoutées");
  });
  it("slug affiché ou explication", () => {
    expect(describeSlug("mon-slug")).toBe("Adresse de l'article (slug) : mon-slug");
    expect(describeSlug(null)).toContain("Aucune adresse");
  });
});
