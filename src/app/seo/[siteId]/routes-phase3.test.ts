import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { navItems } from "@/components/seo/shell/nav-items";

const ROOT = path.join(process.cwd(), "src", "app", "seo", "[siteId]");

describe("routes de la section originalite (phase 3)", () => {
  it.each(["layout.tsx", "loading.tsx", "error.tsx", "page.tsx"])("%s existe", (file) => {
    expect(existsSync(path.join(ROOT, "originalite", file))).toBe(true);
  });

  it("error.tsx est un composant client qui utilise la prop retry", () => {
    const source = readFileSync(path.join(ROOT, "originalite", "error.tsx"), "utf8").replace(/^﻿/, "");
    expect(source.trimStart().startsWith('"use client"')).toBe(true);
    expect(source).toMatch(/\bretry\b/);
    expect(source).not.toMatch(/\breset\b/);
  });

  it("l'entrée de navigation pointe vers une page existante", () => {
    const item = navItems("abc").find((i) => i.id === "originalite");
    expect(item?.href).toBe("/seo/abc/originalite");
    expect(existsSync(path.join(ROOT, item!.href!.split("/")[3]!, "page.tsx"))).toBe(true);
  });
});
