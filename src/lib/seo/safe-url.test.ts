import { describe, expect, it } from "vitest";
import { safeHttpUrl } from "@/lib/seo/safe-url";

describe("safeHttpUrl", () => {
  it("accepte http et https", () => {
    expect(safeHttpUrl("https://exemple.com/a?b=1")).toBe("https://exemple.com/a?b=1");
    expect(safeHttpUrl("  http://exemple.com ")).toBe("http://exemple.com/");
  });

  it("refuse les autres protocoles et les valeurs illisibles", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://exemple.com", "/relatif", "exemple.com", "", "   "]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
    expect(safeHttpUrl(undefined)).toBeNull();
    expect(safeHttpUrl(42)).toBeNull();
  });
});
