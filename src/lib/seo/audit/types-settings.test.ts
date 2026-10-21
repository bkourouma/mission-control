import { describe, expect, it } from "vitest";
import {
  auditSettingsUpdateSchema,
  auditStartOffsetMinutes,
  DEFAULT_AUDIT_SETTINGS,
  MAX_AUDIT_PAGES,
  MAX_REQUESTS_PER_SECOND,
  MAX_SPEED_PAGES,
} from "./types-settings";

describe("DEFAULT_AUDIT_SETTINGS", () => {
  it("respecte la spec et les décisions de l'utilisateur", () => {
    expect(DEFAULT_AUDIT_SETTINGS).toMatchObject({
      frequency: "DAILY",
      hour: 2,
      minute: 0,
      bot: "MOBILE",
      requestsPerSecond: 2,
      maxPages: 5000,
      renderJs: false,
      respectRobots: true,
      sourceSite: true,
      sourceSitemap: true,
      sourceUrlList: false,
      hasCredentials: false,
      speedPages: [],
    });
    expect(MAX_AUDIT_PAGES).toBe(10_000);
    expect(MAX_SPEED_PAGES).toBe(20);
    expect(DEFAULT_AUDIT_SETTINGS.requestsPerSecond).toBeLessThanOrEqual(MAX_REQUESTS_PER_SECOND);
    expect(DEFAULT_AUDIT_SETTINGS.maxPages).toBeLessThanOrEqual(MAX_AUDIT_PAGES);
  });

  it("ne porte aucun identifiant en clair", () => {
    expect(Object.keys(DEFAULT_AUDIT_SETTINGS)).not.toContain("httpCredentials");
    expect(Object.keys(DEFAULT_AUDIT_SETTINGS)).not.toContain("credentials");
  });
});

describe("auditSettingsUpdateSchema", () => {
  it("accepte une mise à jour partielle et vide", () => {
    expect(auditSettingsUpdateSchema.safeParse({}).success).toBe(true);
    expect(auditSettingsUpdateSchema.safeParse({ frequency: "WEEKLY", weekday: 7, hour: 23, minute: 59 }).success).toBe(true);
  });

  it("refuse les valeurs hors bornes avec un message en français", () => {
    const msg = (v: unknown) => {
      const r = auditSettingsUpdateSchema.safeParse(v);
      return r.success ? null : r.error.issues[0]?.message;
    };
    expect(msg({ hour: 24 })).toBe("L'heure est comprise entre 0 et 23.");
    expect(msg({ minute: 60 })).toBe("La minute est comprise entre 0 et 59.");
    expect(msg({ weekday: 0 })).toContain("lundi");
    expect(msg({ requestsPerSecond: MAX_REQUESTS_PER_SECOND + 1 })).toContain("plafonnée");
    expect(msg({ maxPages: MAX_AUDIT_PAGES + 1 })).toContain("au plus");
    expect(msg({ maxPages: 0 })).toContain("une page au moins");
    expect(msg({ frequency: "HOURLY" })).toContain("fréquence");
    expect(msg({ bot: "TABLET" })).toContain("robot");
    expect(msg({ inconnu: 1 })).not.toBeNull();
  });

  it("limite les pages PageSpeed à 20, valides et sans doublon", () => {
    const pages = (n: number) => Array.from({ length: n }, (_, i) => `https://exemple.com/p${i}`);
    expect(auditSettingsUpdateSchema.safeParse({ speedPages: pages(MAX_SPEED_PAGES) }).success).toBe(true);
    expect(auditSettingsUpdateSchema.safeParse({ speedPages: pages(MAX_SPEED_PAGES + 1) }).success).toBe(false);
    expect(auditSettingsUpdateSchema.safeParse({ speedPages: ["ftp://exemple.com"] }).success).toBe(false);
    const r = auditSettingsUpdateSchema.parse({ speedPages: ["https://exemple.com/a", "https://exemple.com/a"] });
    expect(r.speedPages).toEqual(["https://exemple.com/a"]);
  });

  it("exige au moins une source et une adresse quand la liste est choisie", () => {
    expect(auditSettingsUpdateSchema.safeParse({ sourceSite: false, sourceSitemap: false, sourceUrlList: false }).success).toBe(false);
    expect(auditSettingsUpdateSchema.safeParse({ sourceUrlList: true, urlList: [] }).success).toBe(false);
    expect(auditSettingsUpdateSchema.safeParse({ sourceSite: false, sourceSitemap: false, sourceUrlList: true, urlList: ["https://exemple.com/"] }).success).toBe(true);
  });

  it("valide les règles (non vides, bornées) et les identifiants (objet ou null)", () => {
    expect(auditSettingsUpdateSchema.safeParse({ includeRules: ["/blog/*"], excludeRules: ["/admin/*"], stripParams: ["utm_source"] }).success).toBe(true);
    expect(auditSettingsUpdateSchema.safeParse({ excludeRules: [" "] }).success).toBe(false);
    expect(auditSettingsUpdateSchema.safeParse({ credentials: { utilisateur: "a", motDePasse: "b" } }).success).toBe(true);
    expect(auditSettingsUpdateSchema.safeParse({ credentials: null }).success).toBe(true);
    expect(auditSettingsUpdateSchema.safeParse({ credentials: { utilisateur: "", motDePasse: "b" } }).success).toBe(false);
  });
});

describe("auditStartOffsetMinutes", () => {
  it("est déterministe et reste dans la fenêtre", () => {
    expect(auditStartOffsetMinutes("site-1")).toBe(auditStartOffsetMinutes("site-1"));
    for (let i = 0; i < 200; i++) {
      const o = auditStartOffsetMinutes(`cmabc${i}`);
      expect(Number.isInteger(o)).toBe(true);
      expect(o).toBeGreaterThanOrEqual(0);
      expect(o).toBeLessThan(60);
    }
    expect(auditStartOffsetMinutes("site-1", 15)).toBeLessThan(15);
  });

  it("échelonne vraiment les sites", () => {
    const valeurs = new Set(Array.from({ length: 200 }, (_, i) => auditStartOffsetMinutes(`cmabc${i}`)));
    expect(valeurs.size).toBeGreaterThan(40);
  });

  it("vaut 0 pour une fenêtre inutilisable", () => {
    expect(auditStartOffsetMinutes("x", 1)).toBe(0);
    expect(auditStartOffsetMinutes("x", 0)).toBe(0);
    expect(auditStartOffsetMinutes("x", -10)).toBe(0);
    expect(auditStartOffsetMinutes("x", Number.NaN)).toBe(0);
  });
});
