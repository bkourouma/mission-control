import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StructuredScreen, StructuredStatus } from "./structured-screen";
import { STRUCTURED_OLD_AUDIT_MESSAGE } from "./structured-logic";

vi.mock("@/lib/api-client", () => ({ api: () => new Promise(() => undefined) }));

const norm = (s: string) => s.replace(/[  ]/g, " ");
const noop = () => undefined;

describe("StructuredStatus", () => {
  it("aucun audit : message d'invitation", () => {
    const html = norm(renderToStaticMarkup(createElement(StructuredStatus, { loading: false, error: null, view: { kind: "empty" }, onRetry: noop })));
    expect(html).toContain("Aucun audit");
    expect(html).toContain("Lancez un audit");
    expect(html).not.toContain('role="alert"');
  });

  it("audit ancien : message « relancez l'audit », aucun squelette", () => {
    const html = norm(renderToStaticMarkup(createElement(StructuredStatus, { loading: false, error: null, view: { kind: "old", message: STRUCTURED_OLD_AUDIT_MESSAGE }, onRetry: noop })));
    expect(html).toContain("Audit à relancer");
    expect(html).toContain("relancez l&#x27;audit");
    expect(html).not.toContain("aria-busy");
  });

  it("erreur : alerte avec le message et le bouton Réessayer", () => {
    const html = norm(renderToStaticMarkup(createElement(StructuredStatus, { loading: false, error: "Site introuvable.", view: null, onRetry: noop })));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Site introuvable.");
    expect(html).toContain("Réessayer");
  });

  it("chargement : quatre cartes en attente, aucune alerte", () => {
    const html = norm(renderToStaticMarkup(createElement(StructuredStatus, { loading: true, error: null, view: null, onRetry: noop })));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Pages avec données");
    expect(html).toContain("Avertissements");
    expect(html).not.toContain('role="alert"');
  });

  it("audit exploitable : rien à afficher dans la zone d'état", () => {
    expect(renderToStaticMarkup(createElement(StructuredStatus, { loading: false, error: null, view: { kind: "ready" }, onRetry: noop }))).toBe("");
  });
});

describe("StructuredScreen (premier rendu)", () => {
  it("affiche le titre et l'état de chargement, sans bouton d'export", () => {
    const html = norm(renderToStaticMarkup(createElement(StructuredScreen, { siteId: "s1" })));
    expect(html).toContain("Données structurées");
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Exporter en CSV");
  });
});
