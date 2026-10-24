import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WordPressConnectionDto } from "@/lib/seo/wordpress/types";
import { PreviousSendSummary, PublishForm, WordPressPublish } from "./wordpress-publish";
import { WordPressSettings, WordPressSettingsForm, type WordPressSettingsFormProps } from "./wordpress-settings";

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => {};

const conn = (o: Partial<WordPressConnectionDto> = {}): WordPressConnectionDto => ({
  configured: true,
  siteUrl: "https://x.fr",
  defaultCategoryId: 2,
  lastTestAt: "2026-10-24T14:05:00Z",
  lastTestOk: true,
  lastTestMessage: "ok",
  ...o,
});

function settings(o: Partial<WordPressSettingsFormProps> = {}) {
  return html(
    createElement(WordPressSettingsForm, {
      connection: conn(),
      values: { siteUrl: "https://x.fr", username: "", appPassword: "", categoryId: "2" },
      onChange: noop,
      categories: [{ id: 2, name: "Actualités", slug: "actu" }],
      termsError: null,
      errors: {},
      message: null,
      busy: null,
      disabled: false,
      confirmingDelete: false,
      onSave: noop,
      onTest: noop,
      onAskDelete: noop,
      onConfirmDelete: noop,
      onCancelDelete: noop,
      ...o,
    }),
  );
}

const inputTag = (h: string, id: string) => new RegExp(`<input[^>]*id="${id}"[^>]*>`).exec(h)?.[0] ?? "";

describe("WordPressSettingsForm", () => {
  it("configurée : badge, champs, mot de passe jamais en texte clair ni prérempli", () => {
    const h = settings();
    expect(h).toContain("Configurée");
    expect(h).toContain("Adresse du site WordPress");
    expect(h).toContain("Utilisateur WordPress");
    const pw = inputTag(h, "wp-app-password");
    expect(pw).toContain('type="password"');
    expect(pw).toContain('autoComplete="new-password"');
    expect(pw).toContain('value=""');
    expect(h).not.toMatch(/type="text"[^>]*id="wp-app-password"/);
    expect(h).toContain("Laissez vide pour conserver l'actuel.");
    expect(h).toContain("Actualités");
    expect(h).toContain("Tester la connexion");
    expect(h).toContain("Supprimer la connexion");
    expect(h).toContain("testée le 24 octobre 2026");
    expect(h).toContain("Les envois sont toujours des brouillons");
  });
  it("non configurée : badge, pas de suppression ni de catégorie", () => {
    const h = settings({ connection: conn({ configured: false, siteUrl: null, lastTestAt: null }) });
    expect(h).toContain("Non configurée");
    expect(h).not.toContain("Supprimer la connexion");
    expect(h).not.toContain("Catégorie par défaut");
  });
  it("archivé : champs désactivés et mention", () => {
    const h = settings({ disabled: true });
    expect(h).toContain("Ce site est archivé");
    expect(inputTag(h, "wp-site-url")).toContain('disabled=""');
  });
  it("erreur dans role=alert, confirmation de suppression", () => {
    expect(settings({ message: { kind: "error", text: "Échec" } })).toMatch(/role="alert"[^>]*>Échec/);
    expect(settings({ confirmingDelete: true })).toContain("Oui, supprimer");
  });
  it("le composant connecté affiche d'abord un chargement", () => {
    expect(html(createElement(WordPressSettings, { siteId: "s1", archived: false }))).toContain("Chargement");
  });
});

describe("PublishForm", () => {
  const base = {
    title: "Mon titre",
    form: { excerpt: "Résumé", categoryIds: [2], tagIds: [], newTagsText: "" },
    onChange: noop,
    terms: { categories: [{ id: 2, name: "Actu", slug: "a" }], tags: [{ id: 9, name: "seo", slug: "seo" }] },
    termsLoading: false,
    termsError: null,
    busy: false,
    error: null,
    onSubmit: noop,
    onSubmitNew: noop,
    onCancel: noop,
  };
  it("titre en lecture seule, compteur, cases cochées", () => {
    const h = html(createElement(PublishForm, base));
    expect(inputTag(h, "wp-title")).toContain('readOnly=""');
    expect(h).toContain("6 / 300 caractères");
    expect(h).toContain("Nouvelles étiquettes (séparées par des virgules)");
    expect(h).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(h).toContain("Envoyer");
    expect(h).toContain("Annuler");
  });
  it("WordPress injoignable : message et formulaire utilisable", () => {
    const h = html(createElement(PublishForm, { ...base, terms: null, termsError: "WordPress est injoignable" }));
    expect(h).toContain("WordPress est injoignable");
    expect(h).toContain("wp-excerpt");
  });
  it("POST_GONE : conseil et bouton de nouvel article ; autre erreur sans bouton", () => {
    const gone = html(createElement(PublishForm, { ...base, error: { message: "Introuvable", code: "POST_GONE" } }));
    expect(gone).toContain('role="alert"');
    expect(gone).toContain("Envoyer comme nouvel article");
    const other = html(createElement(PublishForm, { ...base, error: { message: "Non", code: "TIMEOUT" } }));
    expect(other).toContain("trop de temps");
    expect(other).not.toContain("Envoyer comme nouvel article");
  });
  it("chargement des listes", () => {
    expect(html(createElement(PublishForm, { ...base, terms: null, termsLoading: true }))).toContain("Chargement des catégories");
  });
});

describe("WordPressPublish / résumé", () => {
  it("ne rend rien avant chargement (rendu serveur)", () => {
    expect(html(createElement(WordPressPublish, { siteId: "s1", documentId: "d1" }))).toBe("");
  });
  it("résumé : lien seulement pour http(s)", () => {
    const ok = html(
      createElement(PreviousSendSummary, {
        previous: { postId: 1, editUrl: "https://x.fr/wp-admin/post.php?post=1", status: "draft", sentAt: "2026-10-24T14:05:00Z" },
      }),
    );
    expect(ok).toContain("Brouillon");
    expect(ok).toContain('rel="noopener noreferrer"');
    expect(ok).toContain('target="_blank"');
    const bad = html(
      createElement(PreviousSendSummary, { previous: { postId: 1, editUrl: "javascript:alert(1)", status: "draft", sentAt: null } }),
    );
    expect(bad).not.toContain("<a ");
  });
});
