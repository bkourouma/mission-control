import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "./retry";

describe("politique de réessai", () => {
  it("5 minutes d'écart, 3 essais au plus", () => {
    expect(RETRY_DELAY_MS).toBe(300_000);
    expect(MAX_ATTEMPTS).toBe(3);
  });
});
