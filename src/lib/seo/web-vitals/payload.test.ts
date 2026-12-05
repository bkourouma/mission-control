import { describe, expect, it } from "vitest";
import { isWebVitalsKeyFormat, normalizeVitalsPath, parseVitalsBeacon, validateVitalsBeacon, WEB_VITALS_MAX_BODY_BYTES, WEB_VITALS_MAX_PATH_LENGTH } from "./payload";

describe("normalisation du chemin", () => {
  it.each([
    ["/", "/"],
    ["/tarifs", "/tarifs"],
    ["/tarifs/", "/tarifs"],
    ["/tarifs///", "/tarifs"],
    ["//a//b", "/a/b"],
    ["/tarifs?utm_source=x&email=a@b.c", "/tarifs"],
    ["/tarifs#prix", "/tarifs"],
    ["/?q=1", "/"],
    ["/caf%C3%A9", "/caf%C3%A9"],
    ["/a/b.html", "/a/b.html"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizeVitalsPath(raw)).toBe(expected);
  });

  it.each([
    ["", "vide"],
    ["tarifs", "sans / initial"],
    ["https://exemple.com/x", "adresse complète"],
    ["/a b", "espace"],
    ["/a\u0000b", "caractère de contrôle"],
    ["/a\nb", "saut de ligne"],
    ["/a\u007fb", "DEL"],
    ["/café", "non ASCII (le navigateur encode)"],
    ["/a‮b", "inversion bidirectionnelle"],
    ["/<script>", "chevrons"],
    ['/a"b', "guillemet"],
    ["/a\\b", "barre oblique inverse"],
    ["/a`b", "accent grave"],
  ])("refuse %j (%s)", (raw) => {
    expect(normalizeVitalsPath(raw)).toBeNull();
  });

  it("refuse les non-chaînes et les chemins bruts démesurés", () => {
    expect(normalizeVitalsPath(42)).toBeNull();
    expect(normalizeVitalsPath(null)).toBeNull();
    expect(normalizeVitalsPath(`/${"a".repeat(500)}`)).toBeNull();
  });

  it("tronque à la longueur maximale sans couper une séquence %XX", () => {
    const long = `/${"a".repeat(WEB_VITALS_MAX_PATH_LENGTH - 2)}%C3%A9`;
    const out = normalizeVitalsPath(long)!;
    expect(out.length).toBeLessThanOrEqual(WEB_VITALS_MAX_PATH_LENGTH);
    expect(out).toMatch(/^\/a+$/);
    expect(normalizeVitalsPath(`/${"b".repeat(300)}`)).toHaveLength(WEB_VITALS_MAX_PATH_LENGTH);
  });

  it("est idempotente", () => {
    for (const raw of ["/a//b/", "/x?y", `/${"c".repeat(250)}`, "/caf%C3%A9/"]) {
      const once = normalizeVitalsPath(raw)!;
      expect(normalizeVitalsPath(once)).toBe(once);
    }
  });
});

describe("validation de l'envoi", () => {
  const ok = { v: 1, p: "/tarifs/?x=1", d: "mobile", m: { TTFB: 380, LCP: 2140, CLS: 0.031 } };

  it("accepte un envoi valide, chemin normalisé, métriques dans l'ordre de référence", () => {
    expect(validateVitalsBeacon(ok)).toEqual({
      path: "/tarifs",
      device: "mobile",
      metrics: [
        { metric: "LCP", value: 2140 },
        { metric: "CLS", value: 0.031 },
        { metric: "TTFB", value: 380 },
      ],
    });
    const full = { v: 1, p: "/", d: "desktop", m: { LCP: 1, INP: 2, CLS: 0, FCP: 4, TTFB: 5 } };
    expect(validateVitalsBeacon(full)?.metrics).toHaveLength(5);
    expect(JSON.stringify(full).length).toBeLessThan(WEB_VITALS_MAX_BODY_BYTES);
  });

  it.each([
    ["version absente", { p: "/", d: "mobile", m: { LCP: 1 } }],
    ["version inconnue", { ...ok, v: 2 }],
    ["clé en trop", { ...ok, ip: "1.2.3.4" }],
    ["appareil inconnu", { ...ok, d: "tv" }],
    ["chemin invalide", { ...ok, p: "pas-un-chemin" }],
    ["aucune métrique", { ...ok, m: {} }],
    ["métrique inconnue", { ...ok, m: { LCP: 1, FID: 10 } }],
    ["métrique en minuscules", { ...ok, m: { lcp: 1 } }],
    ["valeur texte", { ...ok, m: { LCP: "1200" } }],
    ["valeur négative", { ...ok, m: { LCP: -1 } }],
    ["LCP hors bornes", { ...ok, m: { LCP: 500_000 } }],
    ["INP hors bornes", { ...ok, m: { INP: 70_000 } }],
    ["CLS hors bornes", { ...ok, m: { CLS: 42 } }],
    ["métriques en tableau", { ...ok, m: [1, 2] }],
    ["tableau", [ok]],
    ["nul", null],
  ])("refuse : %s", (_label, input) => {
    expect(validateVitalsBeacon(input)).toBeNull();
  });

  it("refuse le JSON invalide et les clés d'objet piégées", () => {
    expect(parseVitalsBeacon("{pas du json")).toBeNull();
    expect(parseVitalsBeacon("")).toBeNull();
    expect(parseVitalsBeacon('{"v":1,"p":"/","d":"mobile","m":{"__proto__":{"x":1},"LCP":1}}')).toBeNull();
    expect(parseVitalsBeacon('{"v":1,"p":"/","d":"mobile","m":{"LCP":1},"__proto__":{}}')).toBeNull();
    expect(parseVitalsBeacon('{"v":1,"p":"/","d":"mobile","m":{"LCP":1e400}}')).toBeNull();
    expect(parseVitalsBeacon('{"v":1,"p":"/","d":"mobile","m":{"LCP":1200}}')).toMatchObject({ path: "/", device: "mobile" });
  });
});

describe("format de la clé", () => {
  it("32 caractères base64 URL-sûre", () => {
    expect(isWebVitalsKeyFormat("A".repeat(32))).toBe(true);
    expect(isWebVitalsKeyFormat("aZ09_-".repeat(5) + "ab")).toBe(true);
    expect(isWebVitalsKeyFormat("A".repeat(31))).toBe(false);
    expect(isWebVitalsKeyFormat("A".repeat(33))).toBe(false);
    expect(isWebVitalsKeyFormat(`${"A".repeat(31)}=`)).toBe(false);
    expect(isWebVitalsKeyFormat(`${"A".repeat(31)}/`)).toBe(false);
    expect(isWebVitalsKeyFormat(undefined)).toBe(false);
  });
});
