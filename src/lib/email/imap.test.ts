import { describe, expect, it } from "vitest";
import { toUidSet } from "@/lib/email/imap";

describe("toUidSet", () => {
  it("compacte les suites consécutives en plages", () => {
    expect(toUidSet([1, 2, 3, 7, 9, 10])).toBe("1:3,7,9:10");
  });
  it("trie et dédoublonne", () => {
    expect(toUidSet([10, 3, 1, 2, 3, 9])).toBe("1:3,9:10");
  });
  it("gère un seul UID et la liste vide", () => {
    expect(toUidSet([42])).toBe("42");
    expect(toUidSet([])).toBe("");
  });
  it("reste courte pour de gros volumes", () => {
    const many = Array.from({ length: 2000 }, (_, i) => 5000 + i);
    expect(toUidSet(many)).toBe("5000:6999");
  });
});
