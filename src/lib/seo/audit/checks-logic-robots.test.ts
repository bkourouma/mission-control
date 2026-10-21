import { describe, expect, it } from "vitest";
import { isAgentFullyBlocked, parseRobotsTxt } from "./checks-logic-robots";

describe("parseRobotsTxt", () => {
  it("lit groupes, règles, sitemaps et Crawl-delay", () => {
    const p = parseRobotsTxt("User-agent: *\nDisallow: /admin/\nAllow: /admin/public\nCrawl-delay: 10\nSitemap: https://e.com/s.xml\n");
    expect(p.groups).toHaveLength(1);
    expect(p.groups[0].rules).toEqual([
      { type: "disallow", path: "/admin/" },
      { type: "allow", path: "/admin/public" },
    ]);
    expect(p.groups[0].crawlDelay).toBe("10");
    expect(p.crawlDelays).toHaveLength(1);
    expect(p.sitemaps).toEqual(["https://e.com/s.xml"]);
    expect(p.invalidLines).toEqual([]);
    expect(p.looksLikeHtml).toBe(false);
  });

  it("tolère BOM, CRLF, commentaires, lignes vides et casse", () => {
    const p = parseRobotsTxt("﻿# commentaire\r\n\r\nUSER-AGENT: Bot # fin\r\nDISALLOW: /x\r\nsitemap: https://e.com/s.xml\r\n");
    expect(p.groups[0].agents).toEqual(["Bot"]);
    expect(p.groups[0].rules).toEqual([{ type: "disallow", path: "/x" }]);
    expect(p.sitemaps).toHaveLength(1);
    expect(p.invalidLines).toEqual([]);
  });

  it("regroupe les User-agent consécutifs", () => {
    const p = parseRobotsTxt("User-agent: a\nUser-agent: b\nDisallow: /\nUser-agent: c\nDisallow: /z\n");
    expect(p.groups).toHaveLength(2);
    expect(p.groups[0].agents).toEqual(["a", "b"]);
  });

  it("signale directive inconnue, valeur manquante, ligne sans deux-points et règle sans agent", () => {
    const p = parseRobotsTxt("Disallow: /avant\nUser-agent: *\nFoo: bar\nSitemap:\nn'importe quoi\nDisallow:\n");
    expect(p.invalidLines.map((l) => l.reason)).toEqual(["regle-sans-agent", "directive-inconnue", "valeur-manquante", "sans-deux-points"]);
    // Disallow vide est légitime
    expect(p.invalidLines.some((l) => l.line === 6)).toBe(false);
  });

  it.each(["<!DOCTYPE html><html>", "  <html lang='fr'>", "<head><title>x</title>"])("détecte un HTML renvoyé : %s", (t) => {
    expect(parseRobotsTxt(t).looksLikeHtml).toBe(true);
  });

  it("tronque le texte d'une ligne invalide", () => {
    const p = parseRobotsTxt("x".repeat(500));
    expect(p.invalidLines[0].text.length).toBe(200);
  });
});

describe("isAgentFullyBlocked", () => {
  it("groupe * qui interdit /", () => {
    const p = parseRobotsTxt("User-agent: *\nDisallow: /\n");
    expect(isAgentFullyBlocked(p, "*")).toBe(true);
    expect(isAgentFullyBlocked(p, "Googlebot")).toBe(true);
  });

  it("ne bloque pas avec Allow: / dans le même groupe ou un simple dossier", () => {
    expect(isAgentFullyBlocked(parseRobotsTxt("User-agent: *\nDisallow: /\nAllow: /\n"), "*")).toBe(false);
    expect(isAgentFullyBlocked(parseRobotsTxt("User-agent: *\nDisallow: /admin/\n"), "*")).toBe(false);
    expect(isAgentFullyBlocked(parseRobotsTxt("User-agent: *\nDisallow:\n"), "*")).toBe(false);
  });

  it("le groupe dédié prime sur *, insensible à la casse", () => {
    const p = parseRobotsTxt("User-agent: *\nDisallow: /\n\nUser-agent: googlebot\nDisallow: /tmp/\n\nUser-agent: GPTBOT\nDisallow: /\n");
    expect(isAgentFullyBlocked(p, "Googlebot")).toBe(false);
    expect(isAgentFullyBlocked(p, "GPTBot")).toBe(true);
    expect(isAgentFullyBlocked(p, "CCBot")).toBe(true); // repli sur *
  });

  it("aucun groupe applicable : pas bloqué", () => {
    expect(isAgentFullyBlocked(parseRobotsTxt("User-agent: autre\nDisallow: /\n"), "GPTBot")).toBe(false);
    expect(isAgentFullyBlocked(parseRobotsTxt(""), "*")).toBe(false);
  });
});
