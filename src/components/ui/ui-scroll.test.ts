import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataTable } from "@/components/seo/ui/data-table";
import { Tabs as SeoTabs } from "@/components/seo/ui/tabs";
import { Checkbox } from "./checkbox";
import { fadeMask, hiddenEdges, revealDelta, ScrollRow } from "./scroll-row";
import { Switch } from "./switch";
import { Table } from "./table";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { FilterBar, Toolbar } from "./toolbar";

describe("calculs de défilement", () => {
  it("bords cachés, avec 1 px de tolérance", () => {
    expect(hiddenEdges({ scrollLeft: 0, clientWidth: 300, scrollWidth: 300.5 })).toEqual({ left: false, right: false });
    expect(hiddenEdges({ scrollLeft: 0, clientWidth: 300, scrollWidth: 500 })).toEqual({ left: false, right: true });
    expect(hiddenEdges({ scrollLeft: 100, clientWidth: 300, scrollWidth: 500 })).toEqual({ left: true, right: true });
    expect(hiddenEdges({ scrollLeft: 199.6, clientWidth: 300, scrollWidth: 500 })).toEqual({ left: true, right: false });
  });
  it("décalage pour ramener l'élément actif", () => {
    const view = { left: 0, right: 300 };
    expect(revealDelta(view, { left: 100, right: 180 })).toBe(0);
    expect(revealDelta(view, { left: 280, right: 360 })).toBe(100);
    expect(revealDelta(view, { left: -50, right: 30 })).toBe(-90);
    expect(revealDelta(view, { left: 60, right: 600 })).toBe(20);
  });
  it("fondu seulement du côté concerné", () => {
    expect(fadeMask({ left: false, right: false })).toBeUndefined();
    expect(fadeMask({ left: true, right: false })).toMatch(/^linear-gradient\(to right, transparent, #000 2\.5rem, #000 100%/);
    expect(fadeMask({ left: false, right: true })).toMatch(/#000 calc\(100% - 2\.5rem\), transparent\)$/);
  });
});

describe("rangées défilantes", () => {
  it("aucune barre ni flèche tant que rien ne déborde", () => {
    const out = renderToStaticMarkup(h(ScrollRow, null, "x"));
    expect(out).toContain("no-scrollbar");
    expect(out).not.toContain("Défiler");
  });
  it("aucune marge négative horizontale : la rangée ne fait pas défiler la page", () => {
    const out = renderToStaticMarkup(h(ScrollRow, null, "x"));
    expect(out).not.toMatch(/[ "]-(m|mx|ml|mr)-/);
    expect(out).toContain("ring-inset");
  });
  it("les deux familles d'onglets passent par la rangée, contraste compris", () => {
    const base = renderToStaticMarkup(h(Tabs, { defaultValue: "a" }, h(TabsList, null, h(TabsTrigger, { value: "a" }, "A"))));
    expect(base).toContain('data-slot="scroll-row"');
    expect(base).not.toContain("text-foreground/60");
    const vertical = renderToStaticMarkup(h(Tabs, { defaultValue: "a", orientation: "vertical" }, h(TabsList, null, "x")));
    expect(vertical).not.toContain("scroll-row");
    const seo = renderToStaticMarkup(h(SeoTabs<"a">, { base: "b", label: "L", items: [{ value: "a", label: "A" }], value: "a", onChange: () => {}, className: "self-start" }));
    expect(seo).toContain('role="tablist"');
    expect(seo).toMatch(/data-slot="scroll-row" class="[^"]*self-start/);
  });
  it("Toolbar défilante : groupe nommé conservé", () => {
    expect(renderToStaticMarkup(h(Toolbar, { label: "Actions", scroll: true, children: "x" }))).toContain('role="group" aria-label="Actions"');
  });
});

describe("FilterBar repliable", () => {
  const filters = h("select", { "aria-label": "Statut" });
  it("bouton « Filtres (n) » et un seul exemplaire des filtres", () => {
    const out = renderToStaticMarkup(h(FilterBar, { filters, collapsible: true, activeCount: 2 }));
    expect(out).toContain("Filtres (2)");
    expect(out).toContain("max-lg:hidden");
    expect(out.match(/<select/g)).toHaveLength(1);
  });
  it("sans collapsible : pas de bouton", () => {
    expect(renderToStaticMarkup(h(FilterBar, { filters }))).not.toContain(">Filtres<");
  });
});

describe("tableaux et contrôles", () => {
  it("Table : première colonne figée en option", () => {
    expect(renderToStaticMarkup(h(Table, { stickyFirstColumn: true }))).toContain('data-first="true"');
    expect(renderToStaticMarkup(h(Table))).toContain('data-first="false"');
  });
  it("DataTable : colonne figée en option, région focalisable", () => {
    const props = { columns: [{ key: "n", header: "Nom", accessor: (r: { n: string }) => r.n }], rows: [{ n: "a" }], getRowId: (r: { n: string }) => r.n };
    const Grid = DataTable<{ n: string }>;
    expect(renderToStaticMarkup(h(Grid, props))).not.toContain("sticky left-0");
    const out = renderToStaticMarkup(h(Grid, { ...props, stickyFirstColumn: true }));
    expect(out).toContain("sticky left-0");
    expect(out).toContain('role="region"');
    expect(out).toContain('tabindex="0"');
  });
  it("case et interrupteur éteints : jeton input (3:1)", () => {
    expect(renderToStaticMarkup(h(Checkbox))).toContain("border-input");
    expect(renderToStaticMarkup(h(Switch))).toContain("data-unchecked:bg-input");
  });
});
