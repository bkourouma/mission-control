import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./sanitize-svg";

const GOOD = `<?xml version="1.0"?><svg viewBox="0 0 100 50" width="100" height="50"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs><path d="M0 0 L100 50" fill="url(#g1)" stroke="#000" stroke-width="2"/><circle cx="10" cy="10" r="5"/><title>Logo</title></svg>`;

/** Une sortie sûre ne contient aucun de ces motifs. */
function expectSafe(result: string | null) {
  if (result === null) return;
  const out = result.replace(' xmlns="http://www.w3.org/2000/svg"', "");
  for (const bad of [/<script/i, /\son\w+\s*=/i, /foreignObject/i, /<image/i, /<style/i, /<a[\s>]/i, /javascript:/i, /https?:/i, /<!DOCTYPE/i, /<!ENTITY/i, /<!--/, /CDATA/]) {
    expect(out).not.toMatch(bad);
  }
}

describe("sanitizeSvg", () => {
  it("garde un SVG légitime fonctionnel et ajoute xmlns", () => {
    const out = sanitizeSvg(GOOD)!;
    expect(out).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(out).toContain('viewBox="0 0 100 50"');
    expect(out).toContain("<linearGradient");
    expect(out).toContain('fill="url(#g1)"');
    expect(out).toContain('d="M0 0 L100 50"');
    expect(out).toContain("<title>Logo</title>");
    expect(out).not.toContain("<?xml");
    expect(out.startsWith("<svg")).toBe(true);
    expect(out.endsWith("</svg>")).toBe(true);
  });

  it("refuse le vide, le texte quelconque et l'absence de racine svg", () => {
    expect(sanitizeSvg("")).toBeNull();
    expect(sanitizeSvg("   ")).toBeNull();
    expect(sanitizeSvg("bonjour")).toBeNull();
    expect(sanitizeSvg("<html><body>x</body></html>")).toBeNull();
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"></svg>')).toBeNull();
    expect(sanitizeSvg("<svg><script>alert(1)</script></svg>")).toBeNull();
  });

  const attacks: Array<[string, string]> = [
    ["script", `<svg><script>alert(1)</script><rect width="5" height="5"/></svg>`],
    ["onload", `<svg onload="alert(1)"><rect width="5" height="5" onclick="x()"/></svg>`],
    ["foreignObject", `<svg><foreignObject><div>x</div></foreignObject><rect width="5" height="5"/></svg>`],
    ["image http", `<svg><image href="http://evil.test/a.png"/><rect width="5" height="5"/></svg>`],
    ["use http", `<svg><use href="http://evil.test/a.svg#x"/><rect width="5" height="5"/></svg>`],
    ["style @import", `<svg><style>@import url(http://evil.test/x.css);</style><rect width="5" height="5"/></svg>`],
    ["fill url externe", `<svg><rect width="5" height="5" fill="url(http://evil.test/x)"/></svg>`],
    ["xlink javascript", `<svg><use xlink:href="javascript:alert(1)"/><rect width="5" height="5"/></svg>`],
    ["doctype entity", `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg><text>&xxe;</text><rect width="5" height="5"/></svg>`],
    ["a href", `<svg><a href="javascript:alert(1)"><rect width="5" height="5"/></a></svg>`],
    ["svg imbriqué", `<svg><svg onload="alert(1)"><rect width="5" height="5"/></svg></svg>`],
    ["casse mélangée", `<SvG OnLoad="alert(1)"><ScRiPt>alert(1)</ScRiPt><RECT width="5" height="5" OnClick="x()"/></SvG>`],
    ["entités encodées", `<svg><use href="&#x6A;avascript:alert(1)"/><rect width="5" height="5" fill="&#106;avascript:alert(1)"/></svg>`],
    ["data dans une valeur", `<svg><rect width="5" height="5" fill="data:text/html,x"/></svg>`],
    ["animation", `<svg><rect width="5" height="5"><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="onload" to="x"/></rect></svg>`],
    ["commentaire et cdata", `<svg><!-- x --><text><![CDATA[<script>alert(1)</script>]]></text><rect width="5" height="5"/></svg>`],
    ["tabulation dans le schéma", `<svg><rect width="5" height="5" fill="java\tscript:alert(1)"/></svg>`],
    ["balises imbriquées", `<svg><sc<script>ript>alert(1)</sc</script>ript><rect width="5" height="5"/></svg>`],
    ["balise reconstituée après retrait", `<svg><scr<script></script>ipt>alert(1)</scr<script></script>ipt><rect width="5" height="5"/></svg>`],
    ["mask externe", `<svg><rect width="5" height="5" mask="url(http://evil.test/m)"/></svg>`],
    ["clip-path externe", `<svg><rect width="5" height="5" clip-path="url(//evil.test/c)"/></svg>`],
    ["instruction de traitement", `<?xml-stylesheet href="http://evil.test/x.css"?><svg><rect width="5" height="5"/></svg>`],
  ];

  for (const [name, input] of attacks) {
    it(`neutralise : ${name}`, () => {
      const out = sanitizeSvg(input);
      expectSafe(out);
      if (out) expect(out).toContain("<rect");
    });
  }

  it("retire un attribut href externe sur use mais garde un fragment interne", () => {
    const out = sanitizeSvg(`<svg><defs><symbol id="s"><rect width="5" height="5"/></symbol></defs><use xlink:href="#s"/><use href="#s"/></svg>`)!;
    expect(out).toContain('<use href="#s"');
    expect(out).not.toContain("xlink");
  });

  it("refuse deux racines ou du texte autour", () => {
    expect(sanitizeSvg(`<svg><rect width="5" height="5"/></svg><svg><rect width="5" height="5"/></svg>`)).toBeNull();
    expect(sanitizeSvg(`avant <svg><rect width="5" height="5"/></svg>`)).toBeNull();
  });

  it("échappe le texte et reste du XML valide", () => {
    const out = sanitizeSvg(`<svg><text>a &amp; b &lt;c&gt;</text></svg>`)!;
    expect(out).toContain("a &amp; b &lt;c&gt;");
  });
});
