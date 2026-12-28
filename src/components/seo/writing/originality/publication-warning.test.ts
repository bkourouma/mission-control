import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublishDialogBody, PublishForm, WordPressPublish } from "../../wordpress/wordpress-publish";
import { makeRun } from "./fixtures";
import { publicationWarning } from "./publication-warning";
import { OriginalityWarning, PublicationWarningView } from "./publication-warning-view";

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const UTC = { timeZone: "UTC" };

describe("publicationWarning", () => {
  it("pas d'avertissement sans relevé ni à 60 ou 85", () => {
    expect(publicationWarning(null)).toBeNull();
    expect(publicationWarning(undefined)).toBeNull();
    expect(publicationWarning(makeRun({}, { score: 60 }))).toBeNull();
    expect(publicationWarning(makeRun({}, { score: 85 }))).toBeNull();
  });
  it("avertissement à 59 et à 0", () => {
    const w59 = publicationWarning(makeRun({}, { score: 59 }), UTC);
    expect(w59?.score).toBe(59);
    expect(w59?.title).toBe("Originalité faible : 59/100");
    expect(w59?.message).toContain("onglet Originalité");
    expect(w59?.message).not.toContain("avant vos dernières modifications");
    expect(publicationWarning(makeRun({}, { score: 0 }), UTC)?.title).toBe("Originalité faible : 0/100");
  });
  it("mentionne une note périmée", () => {
    const w = publicationWarning(makeRun({ stale: true }, { score: 30 }), UTC);
    expect(w?.stale).toBe(true);
    expect(w?.message).toContain("Cette note date d'avant vos dernières modifications");
  });
  it("date de l'analyse", () => {
    expect(publicationWarning(makeRun({}, { score: 30 }), UTC)?.dateLabel).toBe("Analyse du 24 oct. 2026 à 14:05");
  });
});

describe("rendu", () => {
  it("PublicationWarningView : note, score, ton « à surveiller » sans rouge", () => {
    const w = publicationWarning(makeRun({}, { score: 42 }), UTC)!;
    const h = norm(renderToStaticMarkup(createElement(PublicationWarningView, { warning: w })));
    expect(h).toContain('role="note"');
    expect(h).toContain("42/100");
    expect(h).toContain("border-warning/40");
    expect(h).not.toContain("destructive");
    expect(h).not.toContain("disabled");
  });
  it("OriginalityWarning ne rend rien au rendu serveur (avant chargement)", () => {
    const api = { getOriginality: async () => ({ latest: makeRun({}, { score: 10 }), history: [] }) };
    expect(renderToStaticMarkup(createElement(OriginalityWarning, { api, documentId: "d" }))).toBe("");
  });
  it("le formulaire d'envoi existant reste inchangé et sans avertissement", () => {
    const h = norm(
      renderToStaticMarkup(
        createElement(PublishForm, {
          title: "Titre",
          form: { excerpt: "", categoryIds: [], tagIds: [], newTagsText: "" },
          onChange: () => undefined,
          terms: null,
          termsLoading: false,
          termsError: null,
          busy: false,
          error: null,
          onSubmit: () => undefined,
          onSubmitNew: () => undefined,
          onCancel: () => undefined,
        }),
      ),
    );
    expect(h).toContain("Envoyer");
    expect(h).not.toContain("Originalité faible");
  });
  it("le corps du dialogue d'envoi affiche l'encart au-dessus du formulaire, et rien sans notice", () => {
    const form = {
      title: "Titre",
      form: { excerpt: "", categoryIds: [], tagIds: [], newTagsText: "" },
      onChange: () => undefined,
      terms: null,
      termsLoading: false,
      termsError: null,
      busy: false,
      error: null,
      onSubmit: () => undefined,
      onSubmitNew: () => undefined,
      onCancel: () => undefined,
    };
    const warning = publicationWarning(makeRun({}, { score: 30 }), UTC);
    const withNotice = norm(renderToStaticMarkup(createElement(PublishDialogBody, { ...form, notice: createElement(PublicationWarningView, { warning: warning! }) })));
    expect(withNotice).toContain("Originalité faible : 30/100");
    expect(withNotice.indexOf("Originalité faible")).toBeLessThan(withNotice.indexOf('id="wp-title"'));
    const without = norm(renderToStaticMarkup(createElement(PublishDialogBody, form)));
    expect(without).not.toContain("Originalité faible");
    expect(without).toContain('id="wp-title"');
  });
  it("WordPressPublish sans état n'affiche rien, avec ou sans notice", () => {
    expect(renderToStaticMarkup(createElement(WordPressPublish, { siteId: "s", documentId: "d" }))).toBe("");
    expect(renderToStaticMarkup(createElement(WordPressPublish, { siteId: "s", documentId: "d", notice: "x" }))).toBe("");
  });
});
