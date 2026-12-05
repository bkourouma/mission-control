import { describe, expect, it } from "vitest";
import { AI_REFERRAL_SOURCES } from "@/lib/seo/ai-referrals/classify";
import { changeLabel, linkMessage, SOURCE_LABELS, visitsLabel } from "./ai-referrals-panel-logic";

describe("ai-referrals-panel-logic", () => {
  it("un libellé par assistant", () => {
    for (const s of AI_REFERRAL_SOURCES) expect(SOURCE_LABELS[s]).toBeTruthy();
    expect(SOURCE_LABELS.other).toBe("Autres assistants");
  });
  it("messages de liaison", () => {
    expect(linkMessage("linked")).toBeNull();
    expect(linkMessage("not_linked")).toBe("Reliez ce site à Umami dans ses paramètres pour mesurer ces visites.");
    expect(linkMessage("not_configured")).toMatch(/pas configuré/);
  });
  it("variation et pluriel", () => {
    expect(changeLabel(null)).toBeNull();
    expect(changeLabel(12.5)).toBe("+12,5\u00a0%");
    expect(changeLabel(-8)).toBe("\u22128\u00a0%");
    expect(visitsLabel(1)).toBe("1 visite");
    expect(visitsLabel(3)).toBe("3 visites");
  });
});
