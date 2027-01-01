import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, RETRY_DELAY_MS } from "@/lib/alerts/retry";
import {
  ALERT_EMAIL_INVALID_MESSAGE,
  DEFAULT_MAIL_SWITCHES,
  MAX_EMAILS_PER_HOUR,
  MAX_INDIVIDUAL,
  alertEmailAddressSchema,
  alertEmailUpdateSchema,
  buildAlertEmail,
  kindAllowed,
  mailBatchKey,
  mailKey,
  mailOverflowIds,
  mailOverflowKey,
  mergeEmailSettings,
  normalizeAlertEmail,
  planBatch,
  selectAlerts,
  summarizeLogs,
  underHourlyLimit,
  type MailAlert,
  type MailLog,
} from "./email-logic";

const NOW = new Date("2026-12-05T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let n = 0;
const alert = (over: Partial<MailAlert> = {}): MailAlert => {
  n++;
  return { id: `a${n}`, kind: "position_drop", title: `Titre ${n}`, severity: "warning", detail: "{}", firstSeenAt: hoursAgo(1), dedupKey: `seo:k:${n}`, ruleEnabled: null, ...over };
};
const none = summarizeLogs([], NOW, RETRY_DELAY_MS, MAX_ATTEMPTS);

describe("clés du journal", () => {
  it("préfixe « seomail: », jamais « seo: » (collecte WhatsApp)", () => {
    expect(mailKey("abc")).toBe("seomail:abc");
    expect(mailKey("abc").startsWith("seo:")).toBe(false);
    expect(mailOverflowKey(["a", "b"])).toBe("seomail:more:2:a.b");
    expect(mailOverflowKey(["a", "b"]).startsWith("seo:")).toBe(false);
    expect(mailBatchKey("site1", NOW)).toBe(`seomail:batch:site1:${NOW.getTime()}`);
  });

  it("la clé de débordement liste 100 identifiants au plus et se relit", () => {
    const ids = Array.from({ length: 130 }, (_, i) => `id${i}`);
    const key = mailOverflowKey(ids);
    expect(mailOverflowIds(key)).toEqual(ids.slice(0, 100));
    expect(mailOverflowIds("seomail:more:3:a.b")).toEqual([]);
    expect(mailOverflowIds("seomail:abc")).toEqual([]);
    expect(mailOverflowIds("seo:more:1:a")).toEqual([]);
  });
});

describe("adresse du destinataire", () => {
  it("minuscules, espaces de bord retirés", () => {
    expect(normalizeAlertEmail("  Jean.Dupont@Exemple.COM ")).toBe("jean.dupont@exemple.com");
  });
  it("refuse saut de ligne, plusieurs adresses, vide, trop long, sans domaine", () => {
    for (const bad of ["a@b.com\nbcc:x@y.com", "a@b.com\r", "a@b.com, c@d.com", "a@b.com;c@d.com", "", "   ", "sans-arobase", "a@b", `${"a".repeat(250)}@b.com`, "<a@b.com>", "a b@c.com"]) {
      expect(normalizeAlertEmail(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(alertEmailAddressSchema.safeParse("x").error?.issues[0]?.message).toBe(ALERT_EMAIL_INVALID_MESSAGE);
  });
  it("accepte 254 caractères", () => {
    const addr = `${"a".repeat(64)}@${"b".repeat(180)}.com`;
    expect(addr.length).toBeLessThanOrEqual(254);
    expect(normalizeAlertEmail(addr)).toBe(addr);
  });
  it("le corps de mise à jour est strict et non vide", () => {
    expect(alertEmailUpdateSchema.safeParse({}).success).toBe(false);
    expect(alertEmailUpdateSchema.safeParse({ enabled: true, autre: 1 }).success).toBe(false);
    expect(alertEmailUpdateSchema.safeParse({ to: null }).success).toBe(true);
  });
  it("activer sans adresse valide est refusé ; effacer l'adresse d'un site activé aussi", () => {
    const off = { enabled: false, to: null };
    expect(mergeEmailSettings(off, { enabled: true })).toEqual({ error: ALERT_EMAIL_INVALID_MESSAGE });
    expect(mergeEmailSettings(off, { enabled: true, to: "pas une adresse" })).toEqual({ error: ALERT_EMAIL_INVALID_MESSAGE });
    expect(mergeEmailSettings(off, { to: "mauvaise" })).toEqual({ error: ALERT_EMAIL_INVALID_MESSAGE });
    expect(mergeEmailSettings({ enabled: true, to: "a@b.com" }, { to: "" })).toEqual({ error: ALERT_EMAIL_INVALID_MESSAGE });
  });
  it("enregistre une adresse sans activer, puis active", () => {
    const a = mergeEmailSettings({ enabled: false, to: null }, { to: " Moi@Exemple.com " });
    expect(a).toEqual({ value: { enabled: false, to: "moi@exemple.com" } });
    expect(mergeEmailSettings((a as { value: { enabled: boolean; to: string } }).value, { enabled: true })).toEqual({ value: { enabled: true, to: "moi@exemple.com" } });
    expect(mergeEmailSettings({ enabled: false, to: "a@b.com" }, { to: null })).toEqual({ value: { enabled: false, to: null } });
  });
});

describe("interrupteurs par type", () => {
  it("même règle que la collecte WhatsApp", () => {
    expect(kindAllowed("position_drop", null, DEFAULT_MAIL_SWITCHES)).toBe(true);
    expect(kindAllowed("position_drop", null, { ...DEFAULT_MAIL_SWITCHES, positionDrop: false })).toBe(false);
    expect(kindAllowed("traffic_anomaly", null, { ...DEFAULT_MAIL_SWITCHES, trafficDrop: false })).toBe(false);
    expect(kindAllowed("digest", null, { ...DEFAULT_MAIL_SWITCHES, weeklyDigest: false })).toBe(false);
    expect(kindAllowed("position_drop", null, { ...DEFAULT_MAIL_SWITCHES, enabled: false })).toBe(false);
    expect(kindAllowed("inconnu", null, DEFAULT_MAIL_SWITCHES)).toBe(false);
    expect(kindAllowed("custom", true, DEFAULT_MAIL_SWITCHES)).toBe(true);
    expect(kindAllowed("custom", null, DEFAULT_MAIL_SWITCHES)).toBe(true);
    expect(kindAllowed("custom", false, DEFAULT_MAIL_SWITCHES)).toBe(false);
  });
});

describe("sélection", () => {
  it("écarte les alertes de plus de 12 h et celles d'un type coupé", () => {
    const fresh = alert();
    const old = alert({ firstSeenAt: hoursAgo(13) });
    const off = alert({ kind: "leave_top10" });
    const sel = selectAlerts([fresh, old, off], none, { ...DEFAULT_MAIL_SWITCHES, leaveTop10: false }, NOW);
    expect(sel.map((a) => a.id)).toEqual([fresh.id]);
  });

  it("écarte la hausse inhabituelle du trafic (information) et elle seule", () => {
    const up = alert({ kind: "traffic_anomaly", severity: "info" });
    const down = alert({ kind: "traffic_anomaly", severity: "warning" });
    const crit = alert({ kind: "traffic_anomaly", severity: "critical" });
    const kw = alert({ kind: "new_keywords", severity: "info" });
    const custom = alert({ kind: "custom", severity: "info" });
    expect(selectAlerts([up, down, crit, kw, custom], none, DEFAULT_MAIL_SWITCHES, NOW).map((a) => a.id).sort()).toEqual([down.id, crit.id, kw.id, custom.id].sort());
  });

  it("tri : gravité puis ancienneté", () => {
    const info = alert({ severity: "info", firstSeenAt: hoursAgo(5) });
    const warnNew = alert({ severity: "warning", firstSeenAt: hoursAgo(1) });
    const warnOld = alert({ severity: "warning", firstSeenAt: hoursAgo(4) });
    const crit = alert({ severity: "critical", firstSeenAt: hoursAgo(2) });
    expect(selectAlerts([info, warnNew, warnOld, crit], none, DEFAULT_MAIL_SWITCHES, NOW).map((a) => a.id)).toEqual([crit.id, warnOld.id, warnNew.id, info.id]);
  });

  it("écarte ce qui est parti (clé individuelle ou débordement)", () => {
    const [a, b, c] = [alert(), alert(), alert()];
    const logs: MailLog[] = [
      { dedupKey: mailKey(a.id), status: "SENT", attempts: 1, updatedAt: hoursAgo(1) },
      { dedupKey: mailOverflowKey([b.id]), status: "SENT", attempts: 1, updatedAt: hoursAgo(1) },
      { dedupKey: mailBatchKey("s", hoursAgo(1)), status: "SENT", attempts: 1, updatedAt: hoursAgo(1) },
    ];
    expect(selectAlerts([a, b, c], summarizeLogs(logs, NOW, RETRY_DELAY_MS, MAX_ATTEMPTS), DEFAULT_MAIL_SWITCHES, NOW).map((x) => x.id)).toEqual([c.id]);
  });

  it("alerte réarmée depuis : le débordement de l'épisode d'avant ne la fait pas passer pour envoyée", () => {
    const [a, b] = [alert({ firstSeenAt: hoursAgo(1) }), alert({ firstSeenAt: hoursAgo(5) })];
    const logs: MailLog[] = [{ dedupKey: mailOverflowKey([a.id, b.id]), status: "SENT", attempts: 1, updatedAt: hoursAgo(4) }];
    const handled = summarizeLogs(logs, NOW, RETRY_DELAY_MS, MAX_ATTEMPTS, new Map([a, b].map((x) => [x.id, x.firstSeenAt])));
    expect([...handled.sent]).toEqual([b.id]);
  });

  it("échec : attend 5 minutes puis réessaie, abandonne après 3 essais", () => {
    const [recent, ready, tooMany] = [alert(), alert(), alert()];
    const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
    const logs: MailLog[] = [
      { dedupKey: mailKey(recent.id), status: "FAILED", attempts: 1, updatedAt: at(2) },
      { dedupKey: mailKey(ready.id), status: "FAILED", attempts: 2, updatedAt: at(6) },
      { dedupKey: mailKey(tooMany.id), status: "FAILED", attempts: MAX_ATTEMPTS, updatedAt: at(60) },
    ];
    const handled = summarizeLogs(logs, NOW, RETRY_DELAY_MS, MAX_ATTEMPTS);
    expect(selectAlerts([recent, ready, tooMany], handled, DEFAULT_MAIL_SWITCHES, NOW).map((x) => x.id)).toEqual([ready.id]);
  });
});

describe("regroupement et limite horaire", () => {
  it("5 alertes détaillées au plus, le reste en débordement", () => {
    const sel = Array.from({ length: 8 }, () => alert());
    const plan = planBatch(sel);
    expect(plan.individual).toHaveLength(MAX_INDIVIDUAL);
    expect(plan.overflow).toHaveLength(3);
    expect(planBatch(sel.slice(0, 5)).overflow).toHaveLength(0);
  });
  it("6 e-mails par heure et par site", () => {
    expect(underHourlyLimit(MAX_EMAILS_PER_HOUR - 1)).toBe(true);
    expect(underHourlyLimit(MAX_EMAILS_PER_HOUR)).toBe(false);
  });
});

describe("texte de l'e-mail", () => {
  it("ordinateur et mobile d'un même mot-clé : une seule ligne, comptée une fois", () => {
    const drop = (device: string, before: number, after: number | null) =>
      alert({ dedupKey: `seo:position_drop:s1:kw1:${device}:2026-11-30`, detail: JSON.stringify({ before, after, unit: "place", device, keyword: "logiciel syndic" }) });
    const { text, subject } = buildAlertEmail({ siteId: "s1", siteName: "S", plan: planBatch([drop("mobile", 4, null), alert({ title: "Autre" }), drop("desktop", 3, 15)]), appUrl: null });
    expect(subject).toContain("(2)");
    expect(text).toContain("« logiciel syndic » recule : ordinateur 3 → 15, mobile 4 → hors du top 100");
    expect(text).toContain("Autre");
  });

  it("aggravation d'une alerte déjà envoyée par e-mail : dit qu'elle s'aggrave, sans répéter l'annonce", () => {
    const mail = (over: Record<string, unknown>) =>
      buildAlertEmail({ siteId: "s1", siteName: "S", plan: planBatch([alert({ title: "Annonce", severity: "critical", detail: JSON.stringify({ before: 4, after: 30, unit: "place", device: "mobile", keyword: "syndic", ...over }) })]), appUrl: null }).text;
    expect(mail({ mailedAt: "2026-12-01T08:00:00.000Z" })).toContain("La baisse de « syndic » s'aggrave et devient critique : mobile 4 → 30");
    expect(mail({ mailedAt: "2026-12-01T08:00:00.000Z" })).not.toContain("Annonce");
    expect(mail({ mailedAt: "2026-12-01T08:00:00.000Z", announcedRank: 100 })).toContain("La baisse de « syndic » se confirme et devient critique : mobile 4 → 30");
    expect(mail({ announcedAt: "2026-12-01T08:00:00.000Z" })).toContain("Annonce"); // jamais envoyée par e-mail
  });

  it("position inchangée (cannibalisation) : aucune variation affichée", () => {
    const { text } = buildAlertEmail({ siteId: "s1", siteName: "S", plan: planBatch([alert({ kind: "cannibalisation", title: "Autre page", detail: JSON.stringify({ before: 12, after: 12, unit: "place" }) })]), appUrl: null });
    expect(text).not.toContain("→");
  });

  const plan = planBatch([
    alert({ title: "« velo route » perd 8 places", severity: "critical", detail: JSON.stringify({ before: 4, after: 12 }) }),
    alert({ title: "Clics en baisse", detail: JSON.stringify({ before: 320, after: 180, unit: "clic" }) }),
  ]);

  it("objet, vouvoiement, lien et pied de page de désactivation, sans emoji", () => {
    const { subject, text } = buildAlertEmail({ siteId: "s1", siteName: "Mon Site", plan, appUrl: "https://mc.exemple.com/" });
    expect(subject).toBe("Alertes SEO — Mon Site (2)");
    expect(text).toContain("Bonjour,");
    expect(text).toContain("Mission Control a relevé 2 alertes SEO sur le site Mon Site.");
    expect(text).toContain("1. Critique — « velo route » perd 8 places");
    expect(text).toContain("   4 → 12");
    expect(text).toContain("2. À surveiller — Clics en baisse");
    expect(text).toContain("320 → 180 clic");
    expect(text).toContain("Consulter les alertes : https://mc.exemple.com/seo/s1/alertes");
    expect(text).toContain("Paramètres des alertes du site");
    expect(text).toContain("Recevoir aussi les alertes par e-mail");
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("sans adresse d'application : pas de lien", () => {
    const { text } = buildAlertEmail({ siteId: "s1", siteName: "S", plan, appUrl: null });
    expect(text).not.toContain("http");
    expect(text).not.toContain("Consulter les alertes");
  });

  it("ligne de débordement et total dans l'objet", () => {
    const big = planBatch(Array.from({ length: 8 }, () => alert()));
    const { subject, text } = buildAlertEmail({ siteId: "s1", siteName: "S", plan: big, appUrl: "https://x.test" });
    expect(subject).toBe("Alertes SEO — S (8)");
    expect(text).toContain("…et 3 autres alertes.");
    const one = buildAlertEmail({ siteId: "s1", siteName: "S", plan: planBatch(Array.from({ length: 6 }, () => alert())), appUrl: null });
    expect(one.text).toContain("…et 1 autre alerte.");
  });

  it("une seule alerte : singulier", () => {
    const { text, subject } = buildAlertEmail({ siteId: "s1", siteName: "S", plan: planBatch([alert()]), appUrl: null });
    expect(subject).toBe("Alertes SEO — S (1)");
    expect(text).toContain("une alerte SEO");
  });
});
