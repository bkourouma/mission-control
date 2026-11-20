import { describe, expect, it } from "vitest";
import { addMissingHtmlLanguage } from "./metadata-static";
describe("correction déterministe de langue HTML", () => {
  it("ajoute uniquement la langue configurée", () => {
    expect(
      addMissingHtmlLanguage(
        '<!doctype html><html class="site"><head></head><body>Texte</body></html>',
        "fr",
      ),
    ).toBe(
      '<!doctype html><html class="site" lang="fr"><head></head><body>Texte</body></html>',
    );
  });
  it("refuse templates, ambiguïtés, attribut préexistant et valeurs exécutables", () => {
    for (const html of [
      '<html lang="en">',
      "<html><html>",
      "<html>{{value}}",
      "<html><?php x ?>",
    ])
      expect(addMissingHtmlLanguage(html, "fr")).toBeNull();
    expect(addMissingHtmlLanguage("<html>", 'fr" onload="x')).toBeNull();
  });
  it("ignore les faux tags des commentaires et scripts", () => {
    expect(addMissingHtmlLanguage("<!-- <html> -->", "fr")).toBeNull();
    expect(
      addMissingHtmlLanguage('<script>const x="<html>";</script>', "fr"),
    ).toBeNull();
    expect(addMissingHtmlLanguage("<!-- <html> --><html></html>", "fr")).toBe(
      '<!-- <html> --><html lang="fr"></html>',
    );
  });
});
