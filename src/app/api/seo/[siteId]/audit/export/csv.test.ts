import { describe, expect, it } from "vitest";
import { buildCsv, csvResponse, exportFilename } from "./csv";

describe("buildCsv", () => {
  it("BOM UTF-8 en tête, séparateur « ; », CRLF, fin de ligne finale", () => {
    const csv = buildCsv(["A", "B"], [["x", 1]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toBe("﻿A;B\r\nx;1\r\n");
  });
  it("en-tête seul quand il n'y a aucune ligne", () => {
    expect(buildCsv(["Contrôle", "Niveau"], [])).toBe("﻿Contrôle;Niveau\r\n");
  });
  it("décimales à virgule pour les nombres non entiers, entiers intacts", () => {
    expect(buildCsv(["n"], [[3.5], [12], [0.25]])).toBe("﻿n\r\n3,5\r\n12\r\n0,25\r\n");
  });
  it("guillemets autour des champs à risque, guillemets doublés", () => {
    const csv = buildCsv(["t"], [['dit "oui"'], ["a;b"], ["ligne\nsuivante"]]);
    expect(csv).toContain('"dit ""oui"""');
    expect(csv).toContain('"a;b"');
    expect(csv).toContain('"ligne\nsuivante"');
  });
  it("accents conservés", () => {
    expect(buildCsv(["Titre"], [["Éléphant à l'été"]])).toContain("Éléphant à l'été");
  });
  it("nul et indéfini : cellule vide", () => {
    expect(buildCsv(["a", "b", "c"], [[null, undefined, "z"]])).toBe("﻿a;b;c\r\n;;z\r\n");
  });
  it.each(["=SOMME(A1)", "+33123", "-2+3", "@cmd", "\tcmd", "\rcmd", "  =1+1", " +33", " -2", " @a", " \t=1", '  =HYPERLINK("http://x")'])("injection de formule neutralisée : %j", (value) => {
    const csv = buildCsv(["v"], [[value]]);
    const cell = csv.split("\r\n")[1];
    expect(cell.replace(/^"/, "").startsWith("'")).toBe(true);
  });
  it("un nombre négatif reste un nombre (pas d'apostrophe)", () => {
    expect(buildCsv(["v"], [[-4]])).toBe("﻿v\r\n-4\r\n");
  });
});

describe("exportFilename", () => {
  const d = new Date("2026-10-21T10:00:00Z");
  it("forme audit-<domaine>-<type>-AAAA-MM-JJ.csv", () => {
    expect(exportFilename("Exemple.COM", "problemes", d)).toBe("audit-exemple-com-problemes-2026-10-21.csv");
    expect(exportFilename("exemple.com", "pages-controle", d)).toBe("audit-exemple-com-pages-controle-2026-10-21.csv");
  });
  it("seulement [a-z0-9-] : pas d'injection d'en-tête", () => {
    const name = exportFilename('evil"\r\nSet-Cookie: x=1;/../é.fr', "pages", d);
    expect(name).toMatch(/^[a-z0-9.-]+$/);
    expect(name).not.toMatch(/[\r\n";/]/);
  });
  it("domaine vide ou inexploitable : « site »", () => {
    expect(exportFilename("", "pages", d)).toBe("audit-site-pages-2026-10-21.csv");
    expect(exportFilename("???", "pages", d)).toBe("audit-site-pages-2026-10-21.csv");
  });
  it("domaine très long : tronqué", () => {
    expect(exportFilename("a".repeat(500) + ".com", "pages", d).length).toBeLessThan(120);
  });
});

describe("csvResponse", () => {
  it("en-têtes attendus", async () => {
    const res = csvResponse("﻿a\r\n", "audit-x-pages-2026-10-21.csv");
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="audit-x-pages-2026-10-21.csv"; filename*=UTF-8''audit-x-pages-2026-10-21.csv`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Export-Truncated")).toBeNull();
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8
  });
  it("marque la troncature", () => {
    expect(csvResponse("a", "f.csv", true).headers.get("X-Export-Truncated")).toBe("1");
  });
  it("un nom douteux ne peut pas casser l'en-tête", () => {
    expect(csvResponse("a", 'x"\r\ny.csv').headers.get("Content-Disposition")).toBe(`attachment; filename="x---y.csv"; filename*=UTF-8''x%22%0D%0Ay.csv`);
  });
});

describe("Content-Disposition (RFC 5987)", () => {
  it("filename ASCII sûr + filename* UTF-8 encodé", () => {
    const h = csvResponse("a", "audit-été-é.csv").headers.get("Content-Disposition");
    expect(h).toBe("attachment; filename=\"audit-ete-e.csv\"; filename*=UTF-8''audit-%C3%A9t%C3%A9-%C3%A9.csv");
  });
  it("nom ordinaire : filename* identique au nom", () => {
    expect(csvResponse("a", "audit-x-pages-2026-10-21.csv").headers.get("Content-Disposition")).toContain("filename*=UTF-8''audit-x-pages-2026-10-21.csv");
  });
  it("aucune injection d'en-tête : pas de guillemet ni de saut de ligne, caractères réservés encodés", async () => {
    const h = csvResponse("a", 'x"\r\ny;z%.csv').headers.get("Content-Disposition") as string;
    expect(h).not.toMatch(/[\r\n]/);
    expect(h).toBe("attachment; filename=\"x---y-z-.csv\"; filename*=UTF-8''x%22%0D%0Ay%3Bz%25.csv");
    expect((await import("./csv")).encodeRfc5987("a b'(*)")).toBe("a%20b%27%28%2A%29");
  });
});
