import { describe, expect, it } from "vitest";
import { lastGscDay } from "@/lib/seo/alerts/gsc-rules";
import { insightWindows, WINDOW_DAYS } from "./windows";

describe("insightWindows", () => {
  it("se termine au dernier jour publiable par Google, compté à Los Angeles (pas à Paris)", () => {
    // 5 décembre 03 h UTC = 5 décembre 04 h à Paris, mais 4 décembre 19 h à Los Angeles : dernier jour publiable = 2 décembre.
    const w = insightWindows(new Date("2026-12-05T03:00:00Z"));
    expect(w.current).toEqual({ from: "2026-11-05", to: "2026-12-02" });
    expect(w.previous).toEqual({ from: "2026-10-08", to: "2026-11-04" });
  });

  it("utilise le même dernier jour que l'import et les alertes Search Console", () => {
    for (const iso of ["2026-12-05T03:00:00Z", "2026-12-05T12:00:00Z", "2026-03-08T09:30:00Z", "2026-11-01T08:30:00Z"]) {
      const now = new Date(iso);
      expect(insightWindows(now).current.to).toBe(lastGscDay(now));
    }
  });

  it("avec un dernier jour importé plus ancien, les deux fenêtres s'arrêtent à ce jour (28 jours chacune, adjacentes)", () => {
    const w = insightWindows(new Date("2026-12-05T12:00:00Z"), "2026-11-30");
    expect(w.current).toEqual({ from: "2026-11-03", to: "2026-11-30" });
    expect(w.previous).toEqual({ from: "2026-10-06", to: "2026-11-02" });
  });

  it("sans dernier jour, ou avec un dernier jour égal ou postérieur, rien ne change", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const base = insightWindows(now);
    expect(insightWindows(now, undefined)).toEqual(base);
    expect(insightWindows(now, null)).toEqual(base);
    expect(insightWindows(now, base.current.to)).toEqual(base);
    expect(insightWindows(now, "2026-12-10")).toEqual(base);
  });

  it("deux fenêtres consécutives de 28 jours", () => {
    const w = insightWindows(new Date("2026-12-05T12:00:00Z"));
    expect(w.current).toEqual({ from: "2026-11-06", to: "2026-12-03" });
    expect(w.previous).toEqual({ from: "2026-10-09", to: "2026-11-05" });
    expect(WINDOW_DAYS).toBe(28);
  });
});
