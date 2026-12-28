// @vitest-environment node
import { describe, expect, it } from "vitest";
import { creerVerrou } from "./verrou";

describe("creerVerrou", () => {
  it("un double clic ne passe qu'une fois ; une autre clé reste libre ; libéré après la requête", () => {
    const v = creerVerrou();
    expect(v.prendre("a")).toBe(true);
    expect(v.prendre("a")).toBe(false);
    expect(v.prendre("b")).toBe(true);
    v.liberer("a");
    expect(v.prendre("a")).toBe(true);
  });
});
