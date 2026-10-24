import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIT_TABS } from "@/components/seo/shell/audit-tabs-logic";
import { navItems } from "@/components/seo/shell/nav-items";

const ROOT = path.join(process.cwd(), "src", "app", "seo", "[siteId]");
const COMPONENTS = path.join(process.cwd(), "src", "components", "seo");

describe.each(["backlinks", "visibilite-ia"])("routes de la section %s", (section) => {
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

describe("onglet Données structurées de l'audit", () => {
  it.each(["page.tsx", "loading.tsx", "error.tsx"])("%s existe", (file) => {
    expect(existsSync(path.join(ROOT, "audit", "donnees-structurees", file))).toBe(true);
  });

  it("error.tsx est un composant client qui utilise la prop retry", () => {
    const source = readFileSync(path.join(ROOT, "audit", "donnees-structurees", "error.tsx"), "utf8").replace(/^﻿/, "");
    expect(source.trimStart().startsWith('"use client"')).toBe(true);
    expect(source).toMatch(/\bretry\b/);
  });

  it("chaque onglet de l'audit pointe vers une page existante", () => {
    for (const tab of AUDIT_TABS) {
      expect(existsSync(path.join(ROOT, "audit", ...(tab.segment ? [tab.segment] : []), "page.tsx")), `onglet « ${tab.label} »`).toBe(true);
    }
  });
});

describe("composants coquilles des lots 1 à 4", () => {
  it.each([
    "audit/structured/structured-screen.tsx",
    "backlinks/backlinks-screen.tsx",
    "ai-visibility/ai-visibility-screen.tsx",
    "ai-visibility/ai-visibility-settings-section.tsx",
    "wordpress/wordpress-settings-section.tsx",
  ])("%s existe", (file) => {
    expect(existsSync(path.join(COMPONENTS, file))).toBe(true);
  });
});

describe("Paramètres", () => {
  const source = readFileSync(path.join(ROOT, "parametres", "page.tsx"), "utf8");
  it("a une section WordPress et la section Visibilité IA dans la section IA", () => {
    expect(source).toContain('id: "wordpress"');
    expect(source).toContain("<WordPressSettingsSection");
    expect(source).toContain("<AiVisibilitySettingsSection");
  });
});
