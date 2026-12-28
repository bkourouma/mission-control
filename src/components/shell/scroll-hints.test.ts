import { describe, expect, it } from "vitest";
import { scrollHints } from "./scroll-hints";

describe("indices de défilement", () => {
  it("signale le contenu restant", () => {
    expect(scrollHints({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 })).toEqual({ top: false, bottom: false });
    expect(scrollHints({ scrollTop: 0, clientHeight: 300, scrollHeight: 400 })).toEqual({ top: false, bottom: true });
    expect(scrollHints({ scrollTop: 99.5, clientHeight: 300, scrollHeight: 400 })).toEqual({ top: true, bottom: false });
  });
});
