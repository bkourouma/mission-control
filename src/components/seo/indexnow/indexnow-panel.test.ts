import { describe, expect, it } from "vitest";
import { parseUrlLines } from "./indexnow-panel";

describe("parseUrlLines", () => {
  it("une adresse par ligne, lignes vides et espaces ignorés", () => {
    expect(parseUrlLines(" https://a.com/x \r\n\n  \nhttps://a.com/y")).toEqual(["https://a.com/x", "https://a.com/y"]);
    expect(parseUrlLines("")).toEqual([]);
  });
});
