import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml } from "@/lib/email/html";

describe("sanitizeEmailHtml", () => {
  it("conserve la mise en forme utile", () => {
    const out = sanitizeEmailHtml('<table width="600"><tr><td style="color:#333;font-size:14px">Bonjour <b>Awa</b></td></tr></table>');
    expect(out).toContain("<table");
    expect(out).toContain("<b>Awa</b>");
    expect(out).toContain("color:#333");
  });

  it("supprime scripts, gestionnaires d'événements et balises dangereuses", () => {
    const out = sanitizeEmailHtml(
      '<p onclick="steal()">Salut</p><script>alert(1)</script><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="pwd"></form><object data="x"></object><style>body{display:none}</style>',
    )!;
    expect(out).toContain("Salut");
    for (const bad of ["<script", "alert(", "onclick", "<iframe", "<form", "<input", "<object", "<style", "display:none"]) {
      expect(out).not.toContain(bad);
    }
  });

  it("neutralise les liens javascript: et ouvre les liens en sécurité", () => {
    const out = sanitizeEmailHtml('<a href="javascript:alert(1)">piège</a> <a href="https://exemple.com/x">ok</a>')!;
    expect(out).not.toContain("javascript:");
    expect(out).toContain('href="https://exemple.com/x"');
    expect(out).toContain('target="_blank"');
    expect(out).toMatch(/rel="noopener noreferrer nofollow"/);
  });

  it("filtre le CSS pouvant charger des ressources ou superposer la page", () => {
    const out = sanitizeEmailHtml('<div style="background:url(https://track.example/p.png);position:fixed;top:0;color:red">x</div>')!;
    expect(out).not.toContain("url(");
    expect(out).not.toContain("position");
    expect(out).toContain("color:red");
  });

  it("garde le fond ET la couleur du texte ensemble (sinon texte blanc sur fond blanc)", () => {
    const out = sanitizeEmailHtml('<td style="background:#635bff;color:#fff;padding:12px">Stripe</td><a href="https://x.fr" style="background:#635bff;color:#fff;text-decoration:none;border-radius:6px">Payer</a>')!;
    expect(out.match(/background:#635bff/g)).toHaveLength(2);
    expect(out.match(/color:#fff/g)).toHaveLength(2);
    expect(sanitizeEmailHtml('<div style="background:url(https://x.fr/a.png) no-repeat;color:#000">t</div>')).not.toContain("url(");
  });

  it("autorise les images https et data:, pas les autres protocoles", () => {
    const out = sanitizeEmailHtml('<img src="https://cdn.exemple.com/a.png"><img src="data:image/png;base64,AAAA"><img src="javascript:alert(1)"><img src="file:///etc/passwd">')!;
    expect(out).toContain("https://cdn.exemple.com/a.png");
    expect(out).toContain("data:image/png;base64,AAAA");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("file:");
  });

  it("renvoie null quand il n'y a rien d'affichable", () => {
    expect(sanitizeEmailHtml("")).toBeNull();
    expect(sanitizeEmailHtml(false)).toBeNull();
    expect(sanitizeEmailHtml("<div><br></div><script>1</script>")).toBeNull();
    expect(sanitizeEmailHtml("<p>" + "a".repeat(300_000) + "</p>")).toBeNull(); // trop gros : on retombe sur le texte
  });
});
