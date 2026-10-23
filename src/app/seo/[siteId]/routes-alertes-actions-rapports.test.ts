import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { navItems } from "@/components/seo/shell/nav-items";

const ROOT = path.join(process.cwd(), "src", "app", "seo", "[siteId]");

describe.each(["alertes", "actions", "rapports"])("routes de la section %s", (section) => {
  it.each(["layout.tsx", "loading.tsx", "error.tsx", "page.tsx"])("%s existe", (file) => {
    expect(existsSync(path.join(ROOT, section, file))).toBe(true);
  });

  it("error.tsx est un composant client qui utilise la prop retry", () => {
    const source = readFileSync(path.join(ROOT, section, "error.tsx"), "utf8").replace(/^﻿/, "");
    expect(source.trimStart().startsWith('"use client"')).toBe(true);
    expect(source).toMatch(/\bretry\b/);
    expect(source).not.toMatch(/\breset\b/);
  });

  it("l'entrée de navigation pointe vers une page existante", () => {
    const item = navItems("abc").find((i) => i.id === section);
    expect(item?.href).toBeTruthy();
    const segment = item!.href!.split("/")[3];
    expect(segment).toBe(section);
    expect(existsSync(path.join(ROOT, segment, "page.tsx"))).toBe(true);
  });
});

it("la page d'un rapport existe", () => {
  expect(existsSync(path.join(ROOT, "rapports", "[reportId]", "page.tsx"))).toBe(true);
});
