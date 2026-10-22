import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { KEYWORDS_TABS } from "@/components/seo/shell/keywords-tabs-logic";
import { WRITING_TABS } from "@/components/seo/shell/writing-tabs-logic";

const ROOT = path.join(process.cwd(), "src", "app", "seo", "[siteId]");

function pageFile(section: string, segment: string): string {
  return path.join(ROOT, section, ...(segment ? [segment] : []), "page.tsx");
}

describe.each([
  ["mots-cles", KEYWORDS_TABS],
  ["redaction", WRITING_TABS],
] as const)("routes de la section %s", (section, tabs) => {
  it.each(["layout.tsx", "loading.tsx", "error.tsx"])("%s existe", (file) => {
    expect(existsSync(path.join(ROOT, section, file))).toBe(true);
  });

  it("chaque onglet pointe vers une page existante", () => {
    for (const tab of tabs) {
      expect(existsSync(pageFile(section, tab.segment)), `onglet « ${tab.label} »`).toBe(true);
    }
  });
});

it("la page d'un document de rédaction existe", () => {
  expect(existsSync(path.join(ROOT, "redaction", "[docId]", "page.tsx"))).toBe(true);
});
