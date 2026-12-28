import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { anchorTargetIn, SettingsNav, SettingsSection } from "./settings-section";

const section = (collapsible: boolean) => {
  const props = { id: "audit", title: "Audit", collapsible, children: createElement("input", { name: "saisie" }) };
  return renderToStaticMarkup(createElement(SettingsSection, props));
};

describe("SettingsSection", () => {
  it("repliée : le contenu reste monté, seulement masqué", () => {
    const html = section(true);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="audit-contenu"');
    expect(html).toMatch(/<div id="audit-contenu" hidden=""[^>]*><input name="saisie"\/>/);
  });

  it("non repliable : contenu visible et aucun bouton de repli", () => {
    const html = section(false);
    expect(html).not.toContain('hidden=""');
    expect(html).not.toContain("<button");
    expect(html).toContain('<input name="saisie"/>');
  });

  it("une ancre qui vise la section ou son contenu la déplie, pas les autres", () => {
    const inside = new Set(["audit", "champ-audit"]);
    const elements = new Set(["audit", "champ-audit", "general"]);
    const reveal = (hash: string) => anchorTargetIn(hash, (id) => (elements.has(id) ? id : null), { contains: (id: string) => inside.has(id) });
    expect(reveal("#audit")).toBe("audit");
    expect(reveal("#champ-audit")).toBe("champ-audit");
    expect(reveal("#general")).toBeNull();
    expect(reveal("#inconnu")).toBeNull();
    expect(reveal("#")).toBeNull();
    expect(reveal("")).toBeNull();
  });
});

describe("SettingsNav", () => {
  it("propose un lien d'ancre par section (rangée et colonne), avec les titres de groupe", () => {
    const html = renderToStaticMarkup(
      createElement(SettingsNav, {
        groups: [
          { label: "Le site", items: [{ id: "general", label: "Général" }] },
          { label: "Suivi et analyses", items: [{ id: "autopilote", label: "Autopilote" }] },
        ],
      }),
    );
    expect(html).toContain('aria-label="Sections des paramètres"');
    expect(html.match(/href="#general"/g)).toHaveLength(2);
    expect(html.match(/href="#autopilote"/g)).toHaveLength(2);
    expect(html).toContain("Le site");
    expect(html).toContain("Suivi et analyses");
  });
});
