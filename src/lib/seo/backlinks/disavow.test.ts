import { describe, expect, it } from "vitest";
import { DISAVOW_NOTE_MAX_LENGTH, buildDisavowFile, disavowFilename, isValidDomain, sanitizeDisavowNote, validateDisavowEntry, validateDisavowNote } from "./disavow";

describe("validation d'un domaine", () => {
  it("normalise (protocole, www, casse, chemin)", () => {
    const r = validateDisavowEntry({ type: "domain", value: " HTTPS://WWW.Spam-Site.com/page?x=1 " });
    expect(r).toEqual({ ok: true, entry: { type: "domain", value: "spam-site.com", note: null } });
  });
  it("refuse les formes invalides", () => {
    for (const value of ["", "   ", "localhost", "a b.com", "a.com\nb.com", "-a.com", "a..com", "a.c", "exemple", 42, null]) {
      expect(validateDisavowEntry({ type: "domain", value }).ok, String(value)).toBe(false);
    }
  });
  it("accepte une extension en punycode", () => {
    expect(isValidDomain("exemple.xn--p1ai")).toBe(true);
  });
  it("refuse son propre site et ses sous-domaines", () => {
    expect(validateDisavowEntry({ type: "domain", value: "exemple.com" }, { siteDomain: "https://www.exemple.com" })).toMatchObject({ ok: false, error: expect.stringContaining("propre site") });
    expect(validateDisavowEntry({ type: "domain", value: "blog.exemple.com" }, { siteDomain: "exemple.com" }).ok).toBe(false);
    expect(validateDisavowEntry({ type: "domain", value: "autreexemple.com" }, { siteDomain: "exemple.com" }).ok).toBe(true);
  });
  it("domaine accentué : converti en punycode au lieu d'être refusé", () => {
    expect(validateDisavowEntry({ type: "domain", value: "https://www.Café-Éxemple.fr/page" })).toEqual({ ok: true, entry: { type: "domain", value: "xn--caf-xemple-d7ab.fr", note: null } });
    expect(validateDisavowEntry({ type: "domain", value: "exemple.рф" })).toMatchObject({ ok: true, entry: { value: "exemple.xn--p1ai" } });
    // Le site accentué est reconnu par sa forme punycode.
    expect(validateDisavowEntry({ type: "domain", value: "café.fr" }, { siteDomain: "https://www.café.fr" })).toMatchObject({ ok: false, error: expect.stringContaining("propre site") });
  });
  it("type inconnu refusé", () => {
    expect(validateDisavowEntry({ type: "page", value: "a.com" }).ok).toBe(false);
  });
});

describe("validation d'une URL", () => {
  it("http(s) seulement", () => {
    expect(validateDisavowEntry({ type: "url", value: "https://spam.com/a?b=1" })).toMatchObject({ ok: true, entry: { type: "url", value: "https://spam.com/a?b=1" } });
    for (const value of ["ftp://spam.com/a", "javascript:alert(1)", "spam.com/a", "//spam.com/a", "https://spam.com/a b", "https://spam.com/a\nhttps://x.com", "https://", "https://localhost/x"]) {
      expect(validateDisavowEntry({ type: "url", value }).ok, value).toBe(false);
    }
  });
  it("2048 caractères au plus", () => {
    const ok = `https://spam.com/${"a".repeat(2048 - 17)}`;
    expect(ok).toHaveLength(2048);
    expect(validateDisavowEntry({ type: "url", value: ok }).ok).toBe(true);
    expect(validateDisavowEntry({ type: "url", value: `${ok}a` }).ok).toBe(false);
  });
  it("refuse une page de son propre site", () => {
    expect(validateDisavowEntry({ type: "url", value: "https://www.exemple.com/p" }, { siteDomain: "exemple.com" }).ok).toBe(false);
  });
});

describe("note", () => {
  it("sauts de ligne remplacés, espaces réduites, bornée à 500", () => {
    expect(sanitizeDisavowNote("  a\r\nb\n\nc\t d ")).toBe("a b c d");
    expect(sanitizeDisavowNote("   ")).toBeNull();
    expect(sanitizeDisavowNote("x".repeat(900))).toHaveLength(DISAVOW_NOTE_MAX_LENGTH);
  });
  it("absente ou null : pas de note ; autre type : refus", () => {
    expect(validateDisavowNote(undefined)).toEqual({ ok: true, note: null });
    expect(validateDisavowNote(null)).toEqual({ ok: true, note: null });
    expect(validateDisavowNote(3).ok).toBe(false);
    expect(validateDisavowEntry({ type: "domain", value: "a.com", note: 3 }).ok).toBe(false);
  });
  it("la note ne peut pas injecter de ligne dans le fichier", () => {
    const r = validateDisavowEntry({ type: "domain", value: "a.com", note: "motif\ndomain:exemple.com" });
    expect(r).toMatchObject({ ok: true, entry: { note: "motif domain:exemple.com" } });
  });
});

describe("fichier", () => {
  const generatedAt = new Date("2026-10-24T22:30:00Z");

  it("en-tête, domaines d'abord puis pages, triés, sans doublon, notes en commentaire", () => {
    const file = buildDisavowFile({
      siteDomain: "https://www.exemple.com/",
      generatedAt,
      entries: [
        { type: "url", value: "https://z.com/b", note: null },
        { type: "domain", value: "zeta.com", note: "annuaire payant" },
        { type: "domain", value: "Alpha.com", note: null },
        { type: "domain", value: "www.zeta.com", note: "doublon" },
        { type: "url", value: "https://a.com/a", note: "page piégée\nsur deux lignes" },
        { type: "url", value: "https://z.com/b" },
      ],
    });
    expect(file).toBe(
      [
        "# Fichier de désaveu généré par ACC Dashboard",
        "# Site : exemple.com",
        "# Date : 2026-10-24",
        "# Nombre d'entrées : 4",
        "",
        "domain:alpha.com",
        "# annuaire payant",
        "domain:zeta.com",
        "# page piégée sur deux lignes",
        "https://a.com/a",
        "https://z.com/b",
        "",
      ].join("\n"),
    );
    expect(file.endsWith("\n")).toBe(true);
    expect(file).not.toContain("\r");
  });

  it("dédoublonne les pages sans tenir compte de la casse de l'hôte, le chemin garde sa casse", () => {
    const file = buildDisavowFile({
      siteDomain: "exemple.com",
      generatedAt,
      entries: [
        { type: "url", value: "https://A.com/x" },
        { type: "url", value: "https://a.com/x" },
        { type: "url", value: "HTTPS://a.COM/X" },
        { type: "domain", value: "Café.fr" },
        { type: "domain", value: "xn--caf-dma.fr" },
      ],
    });
    expect(file).toContain("# Nombre d'entrées : 3");
    expect(file.split("\n").filter((l) => l === "https://a.com/x")).toHaveLength(1);
    expect(file).toContain("https://a.com/X");
    expect(file.split("\n").filter((l) => l === "domain:xn--caf-dma.fr")).toHaveLength(1);
  });

  it("l'entrée validée garde l'hôte en minuscules et le chemin tel quel", () => {
    expect(validateDisavowEntry({ type: "url", value: "https://Spam.COM/Page?Q=1#Frag" })).toMatchObject({ ok: true, entry: { value: "https://spam.com/Page?Q=1#Frag" } });
  });

  it("ignore les entrées invalides ; liste vide : en-tête seul", () => {
    const file = buildDisavowFile({ siteDomain: "exemple.com", generatedAt, entries: [{ type: "autre", value: "x" }, { type: "domain", value: "" }, { type: "url", value: "https://a.com/ b" }] });
    expect(file).toBe("# Fichier de désaveu généré par ACC Dashboard\n# Site : exemple.com\n# Date : 2026-10-24\n# Nombre d'entrées : 0\n");
  });

  it("nom du fichier", () => {
    expect(disavowFilename("https://www.Exemple.com/x", generatedAt)).toBe("desaveu-exemple.com-2026-10-24.txt");
    expect(disavowFilename("", generatedAt)).toBe("desaveu-site-2026-10-24.txt");
  });
});
