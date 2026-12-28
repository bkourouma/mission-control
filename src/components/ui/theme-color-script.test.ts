import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_COLOR_SCRIPT } from "./theme-color-script";

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");
const css = read("src/app/globals.css");
const chrome = (selector: string) => {
  const found = new RegExp(`^${selector} \\{[^}]*?--browser-chrome:\\s*(#[0-9a-f]{6});`, "m").exec(css);
  if (!found) throw new Error(`--browser-chrome absent de ${selector}`);
  return found[1];
};
const LIGHT = chrome(":root");
const DARK = chrome("\\.dark");

type Meta = { name: string; content: string };

/** Exécute le script avec un faux DOM : la couleur calculée suit la classe posée sur <html>. */
function run({ dark = false, existing, noColor = false }: { dark?: boolean; existing?: Meta; noColor?: boolean } = {}) {
  const root = { dark };
  const head: Meta[] = existing ? [existing] : [];
  const observed: { target: unknown; options: unknown; notify: () => void }[] = [];
  const document = {
    documentElement: root,
    head: { appendChild: (meta: Meta) => head.push(meta) },
    querySelector: (selector: string) => (selector === 'meta[name="theme-color"]' ? (head.find((m) => m.name === "theme-color") ?? null) : null),
    createElement: (tag: string) => {
      expect(tag).toBe("meta");
      return { name: "", content: "" };
    },
  };
  // Valeur entourée d'espaces, comme la rend getPropertyValue pour une propriété personnalisée.
  const getComputedStyle = (element: typeof root) => ({
    getPropertyValue: (name: string) => (noColor || name !== "--browser-chrome" ? "" : ` ${element.dark ? DARK : LIGHT} `),
  });
  class MutationObserver {
    constructor(private notify: () => void) {}
    observe(target: unknown, options: unknown) {
      observed.push({ target, options, notify: this.notify });
    }
  }
  new Function("document", "getComputedStyle", "MutationObserver", THEME_COLOR_SCRIPT)(document, getComputedStyle, MutationObserver);
  return { root, head, observed };
}

describe("script theme-color", () => {
  it.each([
    ["clair", false, LIGHT],
    ["sombre", true, DARK],
  ])("crée la balise meta avec la couleur du thème %s", (_, dark, color) => {
    expect(run({ dark }).head).toEqual([{ name: "theme-color", content: color }]);
  });

  it("suit les changements de classe de <html> sans dupliquer la balise", () => {
    const { root, head, observed } = run();
    expect(observed).toHaveLength(1);
    expect(observed[0].target).toBe(root);
    expect(observed[0].options).toEqual({ attributes: true, attributeFilter: ["class"] });
    for (const [dark, color] of [[true, DARK], [false, LIGHT]] as const) {
      root.dark = dark;
      observed[0].notify();
      expect(head).toEqual([{ name: "theme-color", content: color }]);
    }
  });

  it("réutilise une balise existante", () => {
    const existing = { name: "theme-color", content: "#000000" };
    const { head } = run({ dark: true, existing });
    expect(head).toHaveLength(1);
    expect(existing.content).toBe(DARK);
  });

  it("ne crée rien tant que la couleur n'est pas disponible", () => {
    expect(run({ noColor: true }).head).toEqual([]);
  });

  it("est bien injecté dans <head> par layout.tsx", () => {
    expect(read("src/app/layout.tsx")).toMatch(/<head>\s*<script dangerouslySetInnerHTML=\{\{ __html: THEME_COLOR_SCRIPT \}\} \/>\s*<\/head>/);
  });
});
