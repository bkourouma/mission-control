import { describe, expect, it } from "vitest";
import { applyIsolation, collectIsolationTargets, isolate, restoreIsolation, type IsolableElement } from "./isolate-logic";

class Fake implements IsolableElement {
  parentElement: Fake | null = null;
  children: Fake[] = [];
  private attrs = new Map<string, string>();
  constructor(
    readonly tagName: string,
    readonly name: string,
    attrs: Record<string, string> = {},
  ) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  add(...kids: Fake[]): this {
    for (const k of kids) {
      k.parentElement = this;
      this.children.push(k);
    }
    return this;
  }
  hasAttribute(n: string) {
    return this.attrs.has(n);
  }
  getAttribute(n: string) {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  removeAttribute(n: string) {
    this.attrs.delete(n);
  }
}

/** body > [div#app > [aside, div#contenu > [nav, main > root, footer]], div#toast, script] */
function tree() {
  const root = new Fake("DIV", "root");
  const aside = new Fake("ASIDE", "aside");
  const nav = new Fake("NAV", "nav");
  const footer = new Fake("FOOTER", "footer");
  const main = new Fake("MAIN", "main").add(root);
  const contenu = new Fake("DIV", "contenu").add(nav, main, footer);
  const app = new Fake("DIV", "app").add(aside, contenu);
  const toast = new Fake("DIV", "toast");
  const script = new Fake("SCRIPT", "script");
  const body = new Fake("BODY", "body").add(app, toast, script);
  const html = new Fake("HTML", "html").add(body);
  return { root, aside, nav, footer, main, contenu, app, toast, script, body, html };
}

describe("collectIsolationTargets", () => {
  it("prend les frères de la racine et de chaque ancêtre jusqu'au body, jamais la racine ni ses ancêtres", () => {
    const t = tree();
    const names = collectIsolationTargets(t.root).map((e) => (e as Fake).name);
    expect(names.sort()).toEqual(["aside", "footer", "nav", "toast"]);
  });

  it("ignore les balises sans contenu (script, style…)", () => {
    const t = tree();
    expect(collectIsolationTargets(t.root)).not.toContain(t.script);
  });

  it("racine directement sous le body : ses frères seulement", () => {
    const root = new Fake("DIV", "root");
    const other = new Fake("DIV", "other");
    new Fake("BODY", "body").add(root, other);
    expect(collectIsolationTargets(root)).toEqual([other]);
  });

  it("racine sans parent : rien", () => {
    expect(collectIsolationTargets(new Fake("DIV", "seule"))).toEqual([]);
  });
});

describe("isolate", () => {
  it("pose inert et aria-hidden, puis restaure l'état d'origine", () => {
    const t = tree();
    const restore = isolate(t.root);
    for (const e of [t.aside, t.nav, t.footer, t.toast]) {
      expect(e.hasAttribute("inert")).toBe(true);
      expect(e.getAttribute("aria-hidden")).toBe("true");
    }
    for (const e of [t.root, t.main, t.contenu, t.app, t.body, t.script]) {
      expect(e.hasAttribute("inert")).toBe(false);
      expect(e.getAttribute("aria-hidden")).toBeNull();
    }
    restore();
    for (const e of [t.aside, t.nav, t.footer, t.toast]) {
      expect(e.hasAttribute("inert")).toBe(false);
      expect(e.getAttribute("aria-hidden")).toBeNull();
    }
  });

  it("ne retire pas ce qui existait déjà (déjà inerte, aria-hidden=false)", () => {
    const t = tree();
    t.aside.setAttribute("inert", "");
    t.nav.setAttribute("aria-hidden", "false");
    const restore = isolate(t.root);
    restore();
    expect(t.aside.hasAttribute("inert")).toBe(true);
    expect(t.aside.getAttribute("aria-hidden")).toBeNull();
    expect(t.nav.getAttribute("aria-hidden")).toBe("false");
    expect(t.nav.hasAttribute("inert")).toBe(false);
  });

  it("la restauration est idempotente (double démontage)", () => {
    const t = tree();
    t.footer.setAttribute("aria-hidden", "true");
    const restore = isolate(t.root);
    restore();
    restore();
    expect(t.footer.getAttribute("aria-hidden")).toBe("true");
    expect(t.footer.hasAttribute("inert")).toBe(false);
  });

  it("deux montages successifs (mode strict de React) laissent le DOM propre", () => {
    const t = tree();
    isolate(t.root)();
    const again = isolate(t.root);
    expect(t.aside.hasAttribute("inert")).toBe(true);
    again();
    expect(t.aside.hasAttribute("inert")).toBe(false);
  });

  it("applyIsolation / restoreIsolation en deux temps", () => {
    const t = tree();
    const snaps = applyIsolation([t.aside]);
    expect(snaps).toHaveLength(1);
    restoreIsolation(snaps);
    expect(t.aside.hasAttribute("inert")).toBe(false);
  });
});
