import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge, badgeVariants } from "./badge";
import { Button, buttonVariants } from "./button";
import * as card from "./card";
import * as dialog from "./dialog";
import * as dropdown from "./dropdown-menu";
import { FieldError } from "./field-error";
import * as select from "./select";
import * as tabs from "./tabs";

const html = renderToStaticMarkup;

describe("Button", () => {
  it("loading : désactivé, aria-busy, indicateur et libellé conservé", () => {
    const out = html(createElement(Button, { loading: true }, "Enregistrer"));
    expect(out).toMatch(/ disabled=""/);
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('data-slot="button-spinner"');
    expect(out).toContain("Enregistrer");
  });
  it("au repos : ni désactivé ni occupé", () => {
    const out = html(createElement(Button, null, "Ok"));
    expect(out).not.toMatch(/ disabled=""/);
    expect(out).not.toContain("aria-busy");
    expect(out).not.toContain("button-spinner");
    expect(out).toContain('data-slot="button"');
  });
  it("cible tactile : hauteur minimale, ou zone étendue pour les petites tailles", () => {
    for (const size of ["default", "lg", "icon", "icon-lg"] as const) {
      expect(buttonVariants({ size })).toContain("pointer-coarse:min-h-11");
    }
    for (const size of ["xs", "sm", "icon-xs", "icon-sm"] as const) {
      expect(buttonVariants({ size })).toContain("pointer-coarse:after:absolute");
    }
  });
  it("une position passée par l'appelant l'emporte sur `relative`", () => {
    const out = html(createElement(Button, { size: "icon-sm", className: "absolute top-2" }, "x"));
    expect(/class="([^"]*)"/.exec(out)?.[1].split(" ")).not.toContain("relative");
  });
});

describe("Badge", () => {
  it("variantes sémantiques : texte coloré sur fond à 15 %", () => {
    for (const variant of ["success", "warning", "info", "urgent"] as const) {
      const out = html(createElement(Badge, { variant }, variant));
      expect(out).toContain(`text-${variant}`);
      expect(out).toContain(`bg-${variant}/15`);
    }
  });
  it("variantes existantes conservées", () => {
    for (const variant of ["default", "secondary", "destructive", "outline", "ghost", "link"] as const) {
      expect(badgeVariants({ variant })).toContain("inline-flex");
    }
  });
});

describe("FieldError", () => {
  it("rien sans message, alerte avec message", () => {
    expect(html(createElement(FieldError, null))).toBe("");
    const out = html(createElement(FieldError, { id: "e" }, "Champ requis"));
    expect(out).toContain('role="alert"');
    expect(out).toContain("Champ requis");
  });
});

describe("exports", () => {
  it("les primitives composées exposent leurs exports", () => {
    const expected: [Record<string, unknown>, string[]][] = [
      [card, ["Card", "CardHeader", "CardFooter", "CardTitle", "CardAction", "CardDescription", "CardContent"]],
      [dialog, ["Dialog", "DialogClose", "DialogContent", "DialogDescription", "DialogFooter", "DialogHeader", "DialogOverlay", "DialogPortal", "DialogTitle", "DialogTrigger"]],
      [dropdown, ["DropdownMenu", "DropdownMenuContent", "DropdownMenuItem", "DropdownMenuCheckboxItem", "DropdownMenuRadioItem", "DropdownMenuSubTrigger", "DropdownMenuSubContent"]],
      [select, ["Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"]],
      [tabs, ["Tabs", "TabsList", "TabsTrigger", "TabsContent", "tabsListVariants"]],
    ];
    for (const [mod, names] of expected) {
      for (const name of names) expect(mod[name], name).toBeDefined();
    }
  });
});
