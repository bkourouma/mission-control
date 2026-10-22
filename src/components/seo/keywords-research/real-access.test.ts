import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createKeywordsApi } from "./api-source";
import { ExplorerScreen } from "./explorer-screen";
import { IdeasScreen } from "./ideas-screen";
import { ListsScreen } from "./lists-screen";
import { StrategyScreen } from "./strategy-screen";

const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

describe("accès réel", () => {
  it("l'accès par défaut n'est pas la démonstration : aucun écran n'affiche le bandeau", () => {
    const api = createKeywordsApi(context.siteId);
    expect(api.demo).toBe(false);
    for (const screen of [ExplorerScreen, IdeasScreen, StrategyScreen, ListsScreen]) {
      const h = html(createElement(screen, { context, api }));
      expect(h).not.toContain("Données de démonstration");
      expect(h).not.toContain("fictive");
    }
  });
});

/** Fichiers (hors tests) d'un dossier, récursivement. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("dépendances à la démonstration", () => {
  it("ni les écrans ni les pages de mots-clés n'importent les données de démonstration", () => {
    const roots = ["src/components/seo/keywords-research", "src/app/seo/[siteId]/mots-cles"];
    const offenders = roots
      .flatMap(sources)
      .filter((file) => !/keywords-demo\.ts$|demo-clusters\.ts$/.test(file))
      .filter((file) => /from "[^"]*(keywords-demo|demo-clusters)"/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
