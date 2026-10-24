import { describe, expect, it } from "vitest";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { SerpTopRow } from "@/lib/seo/writing/serp-top10";
import type { SiteTextRow } from "./ports";
import {
  COMPETITOR_MAX,
  LABEL_MAX_CHARS,
  SITE_DOC_MAX,
  SOURCE_TEXT_MAX_CHARS,
  assembleSources,
  competitorSources,
  excludeOwnRows,
  isOwnHost,
  siteSources,
} from "./sources";

function row(position: number, url: string, title = `Titre ${position}`): SerpTopRow {
  return { position, url, domain: new URL(url).hostname, title, description: null };
}

function page(url: string, over: Partial<ReadPage> = {}): ReadPage {
  return {
    url,
    finalUrl: url,
    title: "Page",
    metaDescription: null,
    h1: null,
    lang: "fr",
    headings: [],
    text: "du texte",
    wordCount: 2,
    imagesCount: 0,
    readAt: "2026-10-24T00:00:00.000Z",
    ...over,
  };
}

const words = (n: number) => Array.from({ length: n }, (_, i) => `mot${i}`).join(" ");

function siteRow(id: string, over: Partial<SiteTextRow> = {}): SiteTextRow {
  return {
    id,
    title: "Titre",
    keyword: "mot clé",
    content: `<p>${words(80)}</p>`,
    updatedAt: new Date("2026-10-01"),
    ...over,
  };
}

describe("isOwnHost", () => {
  it("reconnaît le domaine, www et sous-domaines", () => {
    expect(isOwnHost("https://www.exemple.com/a", "exemple.com")).toBe(true);
    expect(isOwnHost("https://blog.exemple.com/a", "https://www.Exemple.com/page")).toBe(true);
    expect(isOwnHost("exemple.com", "exemple.com")).toBe(true);
  });
  it("refuse les faux amis et les URL illisibles", () => {
    expect(isOwnHost("https://monsite.com.evil.com/", "monsite.com")).toBe(false);
    expect(isOwnHost("https://exemple.community/", "exemple.com")).toBe(false);
    expect(isOwnHost("https://notexemple.com/", "exemple.com")).toBe(false);
    expect(isOwnHost("http://", "exemple.com")).toBe(false);
    expect(isOwnHost("", "exemple.com")).toBe(false);
  });
});

describe("excludeOwnRows", () => {
  it("retire le site, ses sous-domaines et ownUrl", () => {
    const rows = [
      row(1, "https://exemple.com/a"),
      row(2, "https://blog.exemple.com/b"),
      row(3, "https://autre.com/page/#haut"),
      row(4, "https://tiers.com/x"),
      row(5, "https://exemple.community/"),
    ];
    const kept = excludeOwnRows(rows, "exemple.com", "https://autre.com/page");
    expect(kept.map((r) => r.position)).toEqual([4, 5]);
  });
  it("garde tout sans ownUrl hors du site", () => {
    expect(excludeOwnRows([row(1, "https://a.com/")], "exemple.com", null)).toHaveLength(1);
  });
});

describe("competitorSources", () => {
  it("rattache par url puis finalUrl, trie, position null à la fin", () => {
    const rows = [row(1, "https://a.com/x"), row(2, "https://b.com/y/")];
    const pages = [
      page("https://inconnu.com/z"),
      page("https://b.com/y#frag"),
      page("https://redirige.com/", { finalUrl: "https://a.com/x" }),
    ];
    const out = competitorSources(pages, rows);
    expect(out.map((s) => s.position)).toEqual([1, 2, null]);
    expect(out[0].url).toBe("https://a.com/x");
    expect(out[0].kind).toBe("COMPETITOR");
    expect(out[0].documentId).toBeNull();
  });
  it("exclut une page qui redirige vers le site lui-même (adresse finale)", () => {
    const pages = [
      page("https://a.com/x", { finalUrl: "https://www.monsite.com/page" }),
      page("https://b.com/y", { finalUrl: "https://monsite.com/p2" }),
      page("https://c.com/z"),
    ];
    const out = competitorSources(pages, [], { ownDomain: "monsite.com" });
    expect(out.map((s) => s.url)).toEqual(["https://c.com/z"]);
    const byUrl = competitorSources([page("https://a.com/x", { finalUrl: "https://z.com/mon-texte/" })], [], { ownUrl: "https://z.com/mon-texte" });
    expect(byUrl).toHaveLength(0);
  });
  it("ignore les pages sans texte et borne le texte", () => {
    const out = competitorSources(
      [
        page("https://a.com/", { text: "   " }),
        page("https://b.com/", { text: "x".repeat(SOURCE_TEXT_MAX_CHARS + 500) }),
      ],
      [],
    );
    expect(out).toHaveLength(1);
    expect(out[0].text).toHaveLength(SOURCE_TEXT_MAX_CHARS);
  });
  it("libellés de repli et troncature", () => {
    const rows = [row(1, "https://a.com/", "Titre SERP")];
    const out = competitorSources(
      [
        page("https://a.com/", { title: " " }),
        page("https://c.com/", { title: "t".repeat(500) }),
        page("https://www.b.com/p", { title: "" }),
      ],
      rows,
    );
    expect(out[0].label).toBe("Titre SERP");
    expect(out[1].label).toBe("t".repeat(LABEL_MAX_CHARS));
    expect(out[2].label).toBe("b.com");
  });
  it("garde au plus 10 concurrents", () => {
    const pages = Array.from({ length: 14 }, (_, i) => page(`https://s${i}.com/`));
    expect(competitorSources(pages, [])).toHaveLength(COMPETITOR_MAX);
  });
});

describe("siteSources", () => {
  it("applique le seuil de 80 mots sur le texte converti", () => {
    const out = siteSources([
      siteRow("a", { content: `<p>${words(79)}</p>` }),
      siteRow("c", { content: `<p>${words(80)}</p>` }),
    ]);
    expect(out.map((s) => s.documentId)).toEqual(["c"]);
  });
  it("convertit le HTML en texte", () => {
    const [s] = siteSources([siteRow("a", { content: `<p>${words(80)}</p><script>alert(1)</script>` })]);
    expect(s.text).not.toContain("<");
    expect(s.text).not.toContain("alert");
    expect(s.kind).toBe("SITE_DOCUMENT");
    expect(s.url).toBeNull();
    expect(s.position).toBeNull();
  });
  it("trie par date décroissante puis id, borne à 25", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      siteRow(`d${String(i).padStart(2, "0")}`, { updatedAt: new Date(2026, 0, 1 + (i % 3)) }),
    );
    const out = siteSources(rows);
    expect(out).toHaveLength(SITE_DOC_MAX);
    expect(out[0].documentId).toBe("d02");
    expect(out[1].documentId).toBe("d05");
  });
  it("libellés de repli et texte borné", () => {
    const out = siteSources([
      siteRow("a", { title: " ", keyword: " mot ", updatedAt: new Date("2026-03-01") }),
      siteRow("b", { title: "", keyword: "", updatedAt: new Date("2026-02-01") }),
      siteRow("c", {
        content: `<p>${words(80)} ${"y".repeat(SOURCE_TEXT_MAX_CHARS)}</p>`,
        updatedAt: new Date("2026-01-01"),
      }),
    ]);
    expect(out[0].label).toBe("mot");
    expect(out[1].label).toBe("Texte sans titre");
    expect(out[2].text).toHaveLength(SOURCE_TEXT_MAX_CHARS);
  });
});

describe("assembleSources", () => {
  it("numérote s1..sN, concurrents d'abord, plafonds respectés", () => {
    const comp = competitorSources(
      Array.from({ length: 12 }, (_, i) => page(`https://s${i}.com/`)),
      [],
    );
    const site = siteSources(Array.from({ length: 30 }, (_, i) => siteRow(`d${i}`)));
    const out = assembleSources([...comp, ...comp], [...site, ...site]);
    expect(out).toHaveLength(35);
    expect(out.map((s) => s.id).slice(0, 3)).toEqual(["s1", "s2", "s3"]);
    expect(out[34].id).toBe("s35");
    expect(out.filter((s) => s.kind === "COMPETITOR")).toHaveLength(10);
    expect(out.filter((s) => s.kind === "SITE_DOCUMENT")).toHaveLength(25);
    expect(out[10].kind).toBe("SITE_DOCUMENT");
  });
  it("accepte des listes vides", () => {
    expect(assembleSources([], [])).toEqual([]);
  });
});
