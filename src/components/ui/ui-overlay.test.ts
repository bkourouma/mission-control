import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Command, filterCommandItems, groupCommandItems, moveActiveId, normalizeSearch } from "./command";
import { runConfirm } from "./confirm-dialog";
import { SegmentedControl } from "./segmented-control";
import { sheetSideClassName } from "./sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";

const items = [
  { id: "a", label: "Réglages généraux", group: "Navigation", keywords: ["paramètres"] },
  { id: "b", label: "Créer un site", group: "Actions" },
  { id: "c", label: "Boîte de réception", group: "Navigation", disabled: true },
  { id: "d", label: "Vue d’ensemble (œuvre)", group: "Actions" },
];
const ids = (query: string) => filterCommandItems(items, query).map((i) => i.id);

describe("recherche de la palette", () => {
  it("ignore accents, casse, apostrophes typographiques et ligatures", () => {
    expect(normalizeSearch("  Éléphant   ŒUVRE ")).toBe("elephant oeuvre");
    expect(ids("REGLAGES")).toEqual(["a"]);
    expect(ids("boite reception")).toEqual(["c"]);
    expect(ids("d'ensemble oeuvre")).toEqual(["d"]);
  });
  it("cherche aussi dans les mots-clés et le groupe ; tous les mots sont exigés", () => {
    expect(ids("parametres")).toEqual(["a"]);
    expect(ids("actions site")).toEqual(["b"]);
    expect(ids("site inconnu")).toEqual([]);
    expect(ids("   ")).toEqual(["a", "b", "c", "d"]);
  });
  it("regroupe dans l'ordre d'apparition", () => {
    expect(groupCommandItems(items).map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([
      ["Navigation", ["a", "c"]],
      ["Actions", ["b", "d"]],
    ]);
  });
  it("déplacement clavier en boucle", () => {
    expect(moveActiveId(["a", "b"], "b", 1)).toBe("a");
    expect(moveActiveId(["a", "b"], "a", -1)).toBe("b");
    expect(moveActiveId(["a", "b"], null, -1)).toBe("b");
    expect(moveActiveId([], "a", 1)).toBeNull();
  });
});

describe("Command", () => {
  it("combobox relié à une liste, première option active", () => {
    const html = renderToStaticMarkup(h(Command, { items }));
    expect(html).toContain('role="combobox"');
    expect(html).toContain('role="listbox"');
    const active = /aria-activedescendant="([^"]+)"/.exec(html)?.[1];
    expect(active).toBeTruthy();
    expect(html).toContain(`id="${active}" role="option" aria-selected="true"`);
    expect(html).toContain("4 résultats");
  });
  it("état vide", () => {
    const html = renderToStaticMarkup(h(Command, { items, query: "zzz" }));
    expect(html).toContain("Aucun résultat.");
    expect(html).not.toContain('role="option"');
    expect(html).not.toContain("aria-activedescendant");
  });
});

describe("SegmentedControl", () => {
  it("radiogroup nommé avec un seul choix coché", () => {
    const html = renderToStaticMarkup(
      h(SegmentedControl<string>, {
        label: "Période",
        value: "30",
        onValueChange: () => {},
        options: [{ value: "7", label: "7 jours" }, { value: "30", label: "30 jours" }],
      }),
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Période"');
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
  });
});

describe("runConfirm", () => {
  it("succès", async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    await expect(runConfirm(action)).resolves.toEqual({ ok: true });
    expect(action).toHaveBeenCalledOnce();
  });
  it("échec : message par défaut ou personnalisé, sans rejet", async () => {
    const fail = () => Promise.reject(new Error("détail technique"));
    await expect(runConfirm(fail)).resolves.toEqual({ ok: false, message: "L'action a échoué. Réessayez." });
    await expect(runConfirm(fail, (e) => (e as Error).message)).resolves.toEqual({ ok: false, message: "détail technique" });
  });
});

describe("Sheet", () => {
  it("le mode responsive n'ajoute le tiroir bas qu'aux côtés latéraux", () => {
    expect(sheetSideClassName("right", true)).toContain("max-md:bottom-0");
    expect(sheetSideClassName("right")).not.toContain("max-md:");
    expect(sheetSideClassName("bottom", true)).not.toContain("max-md:");
  });
});

describe("Table", () => {
  const render = (props: object) =>
    renderToStaticMarkup(
      h(Table, props,
        h(TableHeader, null, h(TableRow, null, h(TableHead, { numeric: true }, "Clics"))),
        h(TableBody, null, h(TableRow, null, h(TableCell, { numeric: true, label: "Clics" }, "12"))),
      ),
    );
  it("version cartes : un seul DOM, data-label et rôles conservés", () => {
    const html = render({ mobileCards: true });
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain('data-label="Clics"');
    expect(html).toContain('role="columnheader"');
    expect(html).toContain('role="cell"');
    expect(html).toContain("text-right");
  });
  it("zone défilante focalisable seulement si nécessaire", () => {
    expect(render({})).not.toContain('tabindex="0"');
    expect(render({ stickyHeader: true })).toContain('tabindex="0"');
    expect(render({ scrollLabel: "Positions" })).toContain('aria-label="Positions"');
  });
});
