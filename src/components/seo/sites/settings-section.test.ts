import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { anchorTargetIn, followAnchor, SettingsNav, SettingsSection } from "./settings-section";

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

describe("followAnchor", () => {
  function setup() {
    const listeners = new Map<string, () => void>();
    const events = {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as Window;
    let resize = () => {};
    const disconnect = vi.fn();
    class Observer {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
    const target = { scrollIntoView: vi.fn() };
    const stop = followAnchor(target, {} as Element, events, Observer);
    return { target, listeners, disconnect, stop, resize: () => resize() };
  }

  it("recale quand le contenu au-dessus grandit", () => {
    const f = setup();
    f.resize();
    expect(f.target.scrollIntoView).toHaveBeenCalledTimes(2);
    f.stop();
  });

  it.each(["wheel", "touchstart", "keydown", "pointerdown"])("ne recale plus dès que l'utilisateur agit (%s)", (type) => {
    const f = setup();
    f.listeners.get(type)!();
    f.resize();
    expect(f.target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(f.disconnect).toHaveBeenCalled();
    expect(f.listeners.size).toBe(0);
  });

  it("une nouvelle ancre remplace la précédente", () => {
    const first = setup();
    const second = setup();
    first.resize();
    expect(first.target.scrollIntoView).toHaveBeenCalledTimes(1);
    second.stop();
  });
});
