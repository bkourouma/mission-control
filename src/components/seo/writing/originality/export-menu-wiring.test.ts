import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WritingApi } from "../api-types";
import { publicationWarning } from "./publication-warning";
import { makeRun } from "./fixtures";

// Les effets ne s'exécutent pas au rendu serveur : le hook de chargement est remplacé par un avertissement fixe,
// et WordPressPublish par un double qui montre la `notice` reçue.
const state = vi.hoisted(() => ({ warning: null as unknown }));

vi.mock("./publication-warning-view", async () => {
  const actual = await vi.importActual<typeof import("./publication-warning-view")>("./publication-warning-view");
  return { ...actual, useOriginalityWarning: (api: unknown) => (api ? state.warning : null) };
});
vi.mock("../../wordpress/wordpress-publish", () => ({
  WordPressPublish: ({ notice }: { notice?: unknown }) => createElement("div", { "data-wp": "1" }, notice as never),
}));

import { ExportMenu } from "../export-menu";

const api = {} as WritingApi;
const reader = { getOriginality: async () => ({ latest: null, history: [] }) };

describe("ExportMenu avec originalityApi", () => {
  it("affiche l'avertissement sous les boutons ET le transmet à la boîte WordPress", () => {
    state.warning = publicationWarning(makeRun({}, { score: 20 }), { timeZone: "UTC" });
    const html = renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d", siteId: "s", originalityApi: reader }));
    expect((html.match(/Originalité faible : 20\/100/g) ?? []).length).toBe(2);
    expect(html).toMatch(/data-wp="1"[^>]*>.*Originalité faible/s);
    // Non bloquant : les boutons d'export ne sont pas désactivés.
    expect(html).not.toMatch(/<button[^>]*? disabled=""/);
  });

  it("sans originalityApi ou sans avertissement : rien de plus", () => {
    state.warning = publicationWarning(makeRun({}, { score: 20 }), { timeZone: "UTC" });
    expect(renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d", siteId: "s" }))).not.toContain("Originalité faible");
    state.warning = null;
    expect(renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d", siteId: "s", originalityApi: reader }))).not.toContain("Originalité faible");
  });
});
