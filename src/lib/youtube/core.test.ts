import { describe, expect, it } from "vitest";
import { composeDigest } from "@/lib/alerts/rules";
import { launchAlertText, shouldAlert } from "@/lib/youtube/alerts";
import {
  addDays,
  competitorIdeaScore,
  contentSplit,
  dailySeries,
  diagnoseVideo,
  formatBig,
  formatClock,
  guessFormat,
  isQuestion,
  languageShares,
  launchBaseline,
  launchCheckpoint,
  monetizationTiers,
  normalizeContentType,
  outlierScores,
  pacificDay,
  parseIsoDuration,
  parseReachCsv,
  parseSubtitles,
  projectMilestones,
  retentionAt,
  retentionDrops,
  sumTotals,
  viewsAtAge,
  weightedCtr,
  ytWindow,
  type DayRow,
  type DiagnosisInput,
  type RetentionPoint,
} from "@/lib/youtube/core";
import { parseChannelRef } from "@/lib/youtube/google";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const row = (day: string, views: number, contentType = "ALL", extra: Partial<DayRow> = {}): DayRow => ({ day, contentType, views, minutesWatched: views * 2, subscribersGained: 3, subscribersLost: 1, likes: 0, comments: 0, shares: 0, ...extra });

describe("périodes", () => {
  it("finit au dernier jour livré par YouTube, la période précédente la touche sans chevauchement", () => {
    expect(ytWindow("7d", "2026-10-10")).toEqual({ start: "2026-10-04", end: "2026-10-10", prevStart: "2026-09-27", prevEnd: "2026-10-03", days: 7 });
    const w = ytWindow("28d", "2026-03-01");
    expect(addDays(w.prevEnd, 1)).toBe(w.start);
  });

  it("découpe les journées à l'heure du Pacifique (celle de YouTube)", () => {
    // 12 oct. 05:00 UTC = 11 oct. 22:00 à Los Angeles
    expect(pacificDay(Date.UTC(2026, 9, 12, 5))).toBe("2026-10-11");
  });
});

describe("totaux et séries", () => {
  const rows = [row("2026-10-01", 10), row("2026-10-03", 30), row("2026-10-03", 20, "SHORTS"), row("2026-09-30", 5)];

  it("additionne uniquement la ligne « ALL » de la période", () => {
    expect(sumTotals(rows, "2026-10-01", "2026-10-03")).toMatchObject({ views: 40, minutesWatched: 80, subscribersGained: 6, subscribersLost: 2 });
  });

  it("complète les jours sans données par des zéros", () => {
    expect(dailySeries(rows, "2026-10-01", "2026-10-03").map((p) => p.views)).toEqual([10, 0, 30]);
  });

  it("répartit par format et masque les formats absents", () => {
    const split = contentSplit(rows, ytWindow("7d", "2026-10-03"));
    expect(split).toEqual([{ type: "SHORTS", views: 20, minutesWatched: 40, previousViews: 0 }]);
  });
});

describe("format des vidéos", () => {
  it("lit les durées ISO 8601 de YouTube", () => {
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT45S")).toBe(45);
    expect(parseIsoDuration("P1DT1S")).toBe(86_401);
    expect(parseIsoDuration("n'importe quoi")).toBe(0);
  });

  it("devine Short / vidéo / live", () => {
    expect(guessFormat({ durationSec: 58, isLive: false })).toBe("SHORT");
    expect(guessFormat({ durationSec: 600, isLive: false })).toBe("VIDEO");
    expect(guessFormat({ durationSec: 30, isLive: true })).toBe("LIVE");
  });
});

describe("score outlier", () => {
  const now = Date.UTC(2026, 9, 12);
  const video = (id: string, views: number, ageDays: number, format: "SHORT" | "VIDEO" = "VIDEO") => ({ id, views, format, publishedAt: new Date(now - ageDays * DAY).toISOString() });

  it("compare chaque vidéo à la médiane de ses voisines du même format", () => {
    const scores = outlierScores([video("a", 1000, 30), video("b", 1000, 40), video("c", 1000, 50), video("hit", 5000, 35), video("s", 90_000, 33, "SHORT")], now);
    expect(scores.get("hit")).toBe(5);
    expect(scores.get("a")).toBe(1);
    expect(scores.get("s")).toBeNull(); // un seul Short : pas de comparaison possible
  });

  it("ne juge pas une vidéo en lancement", () => {
    const scores = outlierScores([video("new", 10, 2), video("a", 1000, 30), video("b", 1000, 40), video("c", 1000, 50)], now);
    expect(scores.get("new")).toBeNull();
  });
});

describe("projections et monétisation", () => {
  it("estime la date des prochains paliers", () => {
    expect(projectMilestones(900, 10, "2026-10-12", 2)).toEqual([
      { target: 1000, days: 10, date: "2026-10-22" },
      { target: 5000, days: 410, date: "2027-11-26" },
    ]);
    expect(projectMilestones(900, 0, "2026-10-12", 1)).toEqual([{ target: 1000, date: null, days: null }]);
  });

  it("vérifie les deux paliers du Programme Partenaire, avec la voie Shorts en alternative", () => {
    const [first, ads] = monetizationTiers({ subscribers: 742, longWatchHours365: 3200.7, shortsViews90: 0, uploads90: 12 });
    expect(first.reached).toBe(true);
    expect(ads.reached).toBe(false);
    expect(ads.alternatives[0]).toEqual({ label: "Heures de visionnage (12 mois, hors Shorts)", current: 3200, target: 4000 });
    expect(monetizationTiers({ subscribers: 1200, longWatchHours365: 10, shortsViews90: 11_000_000, uploads90: 0 })[1].reached).toBe(true);
  });
});

describe("lancement", () => {
  const pub = "2026-10-10T10:00:00.000Z";
  const at = (h: number) => new Date(Date.parse(pub) + h * HOUR).toISOString();

  it("interpole les vues à un âge donné entre deux relevés (0 vue à la publication)", () => {
    const snaps = [{ at: at(2), views: 200 }, { at: at(4), views: 400 }];
    expect(viewsAtAge(snaps, pub, 1)).toBe(100);
    expect(viewsAtAge(snaps, pub, 3)).toBe(300);
    expect(viewsAtAge(snaps, pub, 10)).toBeNull(); // pas de relevé après
  });

  it("refuse d'estimer à travers un trou de relevés trop long", () => {
    expect(viewsAtAge([{ at: at(0.5), views: 10 }, { at: at(20), views: 900 }], pub, 6)).toBeNull();
  });

  it("compare au repère atteint, avec au moins 3 vidéos précédentes relevées", () => {
    const peer = (views: number) => ({ publishedAt: pub, snapshots: [{ at: at(5), views: views * 0.9 }, { at: at(7), views: views * 1.1 }] });
    expect(launchBaseline([peer(100), peer(200)], 6).views).toBeNull();
    expect(launchBaseline([peer(100), peer(200), peer(300)], 6).views).toBe(200);

    const video = { publishedAt: pub, snapshots: [{ at: at(5), views: 600 }, { at: at(7), views: 700 }] };
    const r = launchCheckpoint(video, [peer(100), peer(200), peer(300)], Date.parse(pub) + 7 * HOUR);
    expect(r).toMatchObject({ checkpoint: 6, verdict: "rocket", ratio: 3.3 });
  });

  it("alerte sur un décollage dès 1 h, sur une baisse à partir de 6 h, et sur un concurrent seulement s'il explose à 24 h", () => {
    expect(shouldAlert("OWNED", 1, "rocket")).toBe(true);
    expect(shouldAlert("OWNED", 1, "stalled")).toBe(false);
    expect(shouldAlert("OWNED", 6, "stalled")).toBe(true);
    expect(shouldAlert("OWNED", 24, "normal")).toBe(false);
    expect(shouldAlert("COMPETITOR", 6, "rocket")).toBe(false);
    expect(shouldAlert("COMPETITOR", 24, "rocket")).toBe(true);
  });

  it("rédige l'alerte avec le chiffre, la comparaison, le conseil et le lien", () => {
    const text = launchAlertText({ kind: "OWNED", channel: "@moi", title: "Ma vidéo", videoId: "abc", hours: 6, views: 1200, baseline: 400, verdict: "rocket", ratio: 3, appUrl: "https://mc.test/" });
    expect(text.split("\n")[0]).toBe("🚀 « Ma vidéo » décolle : 1\u202f200 vues en 6 h (×3 votre normale de 400)");
    expect(text).toContain("https://mc.test/youtube/videos/abc");
  });
});

describe("rétention et transcription", () => {
  const srt = "1\n00:00:00,000 --> 00:00:04,000\nBonjour à tous\n\n2\n00:00:58,500 --> 00:01:03,000\nAvant de commencer, un mot de notre sponsor\n\n3\n00:01:03,000 --> 00:01:08,000\n<i>Revenons au sujet</i>\n";

  it("lit le SRT de Descript (et le WebVTT)", () => {
    expect(parseSubtitles(srt)).toEqual([
      { start: 0, end: 4, text: "Bonjour à tous" },
      { start: 58.5, end: 63, text: "Avant de commencer, un mot de notre sponsor" },
      { start: 63, end: 68, text: "Revenons au sujet" },
    ]);
    expect(parseSubtitles("WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nSalut")).toEqual([{ start: 1, end: 2.5, text: "Salut" }]);
  });

  it("repère le décrochage le plus fort et ce qui était dit à ce moment", () => {
    // Vidéo de 200 s : chute brutale de 15 points vers 60 s (30 % de la vidéo).
    const curve: RetentionPoint[] = Array.from({ length: 101 }, (_, i) => [i / 100, i < 30 ? 0.8 - i * 0.002 : 0.6 - i * 0.002, 0.5]);
    const drops = retentionDrops(curve, 200, parseSubtitles(srt), 1);
    expect(drops).toHaveLength(1);
    expect(drops[0].atSec).toBeGreaterThanOrEqual(55);
    expect(drops[0].atSec).toBeLessThanOrEqual(65);
    expect(drops[0].said).toContain("sponsor");
    expect(retentionAt(curve, 200, 0)).toBeCloseTo(0.8);
  });
});

describe("diagnostic d'une vidéo", () => {
  const base: DiagnosisInput = { format: "VIDEO", durationSec: 600, views: 2000, impressions: 40_000, ctr: 0.05, avgViewPercent: 40, retention30s: 0.7, subscribersGained: 10, outlier: 1, channel: { ctr: 0.05, avgViewPercent: 40, impressions: 40_000, subsPer1000: 5 } };
  const areas = (i: DiagnosisInput) => diagnoseVideo(i).map((f) => `${f.level}:${f.area}`);

  it("ne signale rien pour une vidéo dans la normale", () => {
    expect(diagnoseVideo(base)).toEqual([]);
  });

  it("pointe la miniature quand le taux de clic est faible, l'accroche quand le public part tôt", () => {
    expect(areas({ ...base, ctr: 0.018 })).toContain("bad:miniature");
    expect(areas({ ...base, retention30s: 0.45 })).toContain("bad:accroche");
  });

  it("repère une bonne vidéo peu montrée par YouTube", () => {
    expect(areas({ ...base, impressions: 5000, ctr: 0.06, avgViewPercent: 45 })).toContain("warn:sujet");
  });

  it("salue un sujet gagnant et une vidéo qui recrute", () => {
    expect(areas({ ...base, outlier: 4, subscribersGained: 30 })).toEqual(expect.arrayContaining(["good:sujet", "good:abonnement"]));
  });
});

describe("rapports d'impressions", () => {
  it("lit le CSV de la Reporting API et pondère le taux de clic par les impressions", () => {
    const rows = parseReachCsv("date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\r\n20261010,UC1,vidA,1000,0.05\r\n20261010,UC1,vidB,3000,0.01\r\n");
    expect(rows).toEqual([
      { day: "2026-10-10", videoId: "vidA", impressions: 1000, ctr: 0.05 },
      { day: "2026-10-10", videoId: "vidB", impressions: 3000, ctr: 0.01 },
    ]);
    expect(weightedCtr(rows)).toBeCloseTo(0.02);
    expect(weightedCtr([])).toBeNull();
  });
});

describe("idées, commentaires, langues", () => {
  it("reconnaît une question ou une demande de vidéo", () => {
    expect(isQuestion("Tu peux faire une vidéo sur Claude et WhatsApp ?")).toBe(true);
    expect(isQuestion("Comment tu fais pour automatiser ta facturation")).toBe(true);
    expect(isQuestion("Super vidéo merci !")).toBe(false);
  });

  it("note mieux un concurrent qui explose récemment", () => {
    expect(competitorIdeaScore(10, 0)).toBe(100);
    expect(competitorIdeaScore(10, 60)).toBe(50);
    expect(competitorIdeaScore(3, 0)).toBeLessThan(competitorIdeaScore(6, 0));
  });

  it("calcule la part des vues venant des pays de chaque langue doublée", () => {
    const s = languageShares([{ country: "US", views: 30 }, { country: "MX", views: 10 }, { country: "IN", views: 10 }, { country: "FR", views: 50 }]);
    expect(s).toEqual({ en: 0.3, es: 0.1, hi: 0.1 });
  });

  it("retrouve une chaîne d'après ce qu'on colle", () => {
    expect(parseChannelRef("https://www.youtube.com/@MrBeast/videos")).toEqual({ handle: "@MrBeast" });
    expect(parseChannelRef("@ia.facile")).toEqual({ handle: "@ia.facile" });
    expect(parseChannelRef("https://youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA")).toEqual({ id: "UCX6OQ3DkcsbYNE6H8uQQuVA" });
    expect(parseChannelRef("https://example.com/x y")).toBeNull();
  });
});

describe("formats d'affichage", () => {
  it("abrège les grands nombres et les durées à la française", () => {
    expect(formatBig(9_999)).toBe("9\u202f999");
    expect(formatBig(48_300)).toBe("48,3 k");
    expect(formatBig(2_500_000)).toBe("2,5 M");
    expect(formatClock(3723)).toBe("1:02:03");
    expect(formatClock(65)).toBe("1:05");
  });
});

describe("message WhatsApp groupé", () => {
  it("met le point YouTube du lundi en entier, en tête, et les alertes ponctuelles à la suite", () => {
    const text = composeDigest(
      [
        { key: "y", kind: "youtube", text: "🚀 « A » décolle\nconseil" },
        { key: "w", kind: "youtube-weekly", text: "📺 @moi — semaine\n• Abonnés : +12" },
      ],
      "https://mc.test",
    );
    expect(text.startsWith("📺 @moi — semaine\n• Abonnés : +12")).toBe(true);
    expect(text).toContain("• 🚀 « A » décolle");
  });
});

describe("formats renvoyés par YouTube Analytics", () => {
  it("ramène le camelCase de l'API à nos constantes", () => {
    expect(normalizeContentType("videoOnDemand")).toBe("VIDEO_ON_DEMAND");
    expect(normalizeContentType("liveStream")).toBe("LIVE_STREAM");
    expect(normalizeContentType("shorts")).toBe("SHORTS");
    expect(normalizeContentType("SHORTS")).toBe("SHORTS");
    expect(normalizeContentType(undefined)).toBe("UNSPECIFIED");
  });
});
