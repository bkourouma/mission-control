import { describe, expect, it } from "vitest";
import { globMatch } from "./glob-match";

describe("globMatch : correspondance", () => {
  it("motif sans joker : préfixe, ou égalité si ancré", () => {
    expect(globMatch("/blog/", "/blog/article", false)).toBe(true);
    expect(globMatch("/blog/", "/autre/blog/", false)).toBe(false);
    expect(globMatch("/a.b", "/a.b/c", true)).toBe(false);
    expect(globMatch("/a.b", "/a.b", true)).toBe(true);
    expect(globMatch("/a.b", "/axb", false)).toBe(false); // le point est littéral
  });

  it("joker au milieu et en fin", () => {
    expect(globMatch("/*?session=", "/a/b?session=2", false)).toBe(true);
    expect(globMatch("/*?session=", "/a/b", false)).toBe(false);
    expect(globMatch("/a*", "/a", false)).toBe(true);
    expect(globMatch("/a*", "/a", true)).toBe(true);
    expect(globMatch("/*.pdf", "/x/y.pdf", true)).toBe(true);
    expect(globMatch("/*.pdf", "/x/y.pdf?v=1", true)).toBe(false);
    expect(globMatch("/*.pdf", "/x/y.pdf?v=1", false)).toBe(true);
  });

  it("jokers consécutifs et retour sur le dernier joker", () => {
    expect(globMatch("/**a***b", "/xxaxxb", true)).toBe(true);
    expect(globMatch("/*ab*ab", "/abab", true)).toBe(true);
    expect(globMatch("/*aab", "/aaab", true)).toBe(true);
    expect(globMatch("/*aab", "/aaba", true)).toBe(false);
    expect(globMatch("*", "", true)).toBe(true);
  });

  it("le joker couvre aussi les retours à la ligne", () => {
    expect(globMatch("/a*b", "/a\n\nb", true)).toBe(true);
  });

  it("motif vide : préfixe vide (tout), ancré seulement le texte vide", () => {
    expect(globMatch("", "/a", false)).toBe(true);
    expect(globMatch("", "/a", true)).toBe(false);
    expect(globMatch("", "", true)).toBe(true);
  });

  it("le dollar au milieu et les autres caractères spéciaux sont littéraux", () => {
    expect(globMatch("/a$b", "/a$b", true)).toBe(true);
    expect(globMatch("/(a|b)+[x]", "/(a|b)+[x]", true)).toBe(true);
    expect(globMatch("/(a|b)+[x]", "/a", false)).toBe(false);
  });
});
