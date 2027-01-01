import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur d'alertes contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./alertes");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-alertes-"));
  const url = toUrl(join(dir, "collecte.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  mod = await import("./alertes");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.seoSiteAlertSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-01T08:00:00.000Z");
const T1 = new Date("2026-10-02T08:00:00.000Z");
const T2 = new Date("2026-10-03T08:00:00.000Z");

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ctxOf = (id: string, over: Partial<CollectContext> = {}, site: Partial<CollectSite> = {}): CollectContext => ({
  site: { id, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...site },
  now: T2,
  since: null,
  ...over,
});

let n = 0;
const mkAlert = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoAlert.create({
    data: {
      siteId,
      kind: "page_error",
      dedupKey: `seo:test:${siteId}:${++n}`,
      subject: "https://exemple.com/contact",
      title: "Alerte",
      severity: "warning",
      status: "OPEN",
      firstSeenAt: T0,
      lastSeenAt: T0,
      ...over,
    },
  });

describe("collecteAlertes", () => {
  it("cas nominal : champs, priorités, types d'action et tri", async () => {
    const site = await mkSite();
    const info = await mkAlert(site.id, { kind: "new_keywords", subject: "3 requêtes", title: "Nouveaux mots-clés", severity: "info" });
    const crit = await mkAlert(site.id, { kind: "page_error", title: "Page en erreur", severity: "critical", detail: JSON.stringify({ before: 200, after: 503 }) });
    const chute = await mkAlert(site.id, {
      kind: "position_drop",
      subject: "avocat paris",
      title: "Chute de position",
      status: "SEEN",
      detail: JSON.stringify({ before: 4, after: 12, unit: "place" }),
    });
    const trafic = await mkAlert(site.id, { kind: "traffic_drop", subject: "semaine 40", title: "Baisse du trafic", severity: "warning" });
    await mkAlert(site.id, { kind: "custom", subject: "avocat", title: "Règle", severity: "warning" });

    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.source).toBe("ALERT");
    expect(r.unchanged).toBe(false);
    expect(r.candidates).toHaveLength(5);
    expect(r.candidates[0].sourceRef).toBe(crit.id);
    expect(r.candidates[r.candidates.length - 1].sourceRef).toBe(info.id);
    expect(r.candidates.map((c) => c.priority)).toEqual(["HIGH", "MEDIUM", "MEDIUM", "MEDIUM", "LOW"]);

    const c = r.candidates.find((x) => x.sourceRef === crit.id)!;
    expect(c).toMatchObject({ siteId: site.id, source: "ALERT", title: "Page en erreur", pageUrl: "https://exemple.com/contact", kind: "CODE", rationale: "Avant : 200 ; après : 503" });
    expect(c.key).toMatch(/^seo:test:/);
    expect(c.detail).toContain("https://exemple.com/contact");

    const d = r.candidates.find((x) => x.sourceRef === chute.id)!;
    expect(d.kind).toBe("CODE"); // site sans WordPress
    expect(d.pageUrl).toBeNull();
    expect(d.rationale).toBe("Avant : 4e place ; après : 12e place");
    expect(d.detail).toContain("avocat paris");

    expect(r.candidates.find((x) => x.sourceRef === trafic.id)!.kind).toBe("EXTERNAL_MANUAL");
    expect(r.candidates.find((x) => x.sourceRef === info.id)!.rationale).toBe("");
    expect(r.candidates.filter((x) => x.kind === "EXTERNAL_MANUAL")).toHaveLength(2); // traffic_drop et custom
  });

  it("cannibalisation possible : action de contenu, phrase prudente, jamais présentée comme certaine", async () => {
    const site = await mkSite();
    const a = await mkAlert(site.id, {
      kind: "cannibalisation",
      dedupKey: `seo:cannibalisation:${site.id}:k1:mobile:2026-11-30`,
      subject: "casque velo ville",
      title: "Cannibalisation possible sur « casque velo ville » (mobile) : la page classée n'est plus /casques, position 4 vers 18",
      detail: JSON.stringify({ before: 4, after: 18, unit: "place", device: "mobile", keyword: "casque velo ville", page: "https://exemple.com/blog/choisir-casque" }),
    });
    const r = await mod.collecteAlertes(ctxOf(site.id));
    const c = r.candidates.find((x) => x.sourceRef === a.id)!;
    expect(c.kind).toBe("CODE"); // site sans WordPress, comme les alertes de positions
    expect(c.detail).toContain("semble prendre la place de la page cible");
    expect(c.detail).toContain("vérifiez le maillage interne");
    expect(c.rationale).toBe("Avant : 4e place ; après : 18e place");
  });

  it("chute vue sur un seul relevé : priorité basse et consigne d'attendre ; confirmée, elle redevient une action", async () => {
    const site = await mkSite();
    const base = { before: 5, after: null, unit: "place" };
    const attente = await mkAlert(site.id, { kind: "position_drop", subject: "syndic", detail: JSON.stringify({ ...base, awaitingConfirmation: true }) });
    const confirmee = await mkAlert(site.id, { kind: "position_drop", subject: "locative", severity: "critical", detail: JSON.stringify(base) });
    const r = await mod.collecteAlertes(ctxOf(site.id));
    const a = r.candidates.find((x) => x.sourceRef === attente.id)!;
    expect(a.priority).toBe("LOW");
    expect(a.detail).toContain("attendez le prochain relevé");
    expect(a.detail).not.toContain("revoyez le contenu");
    expect(a.rationale).toBe("Avant : 5e place ; après : hors du top 100");
    const b = r.candidates.find((x) => x.sourceRef === confirmee.id)!;
    expect(b.priority).toBe("HIGH");
    expect(b.detail).toContain("revoyez le contenu");
  });

  it("variation inhabituelle du trafic : une baisse devient une action manuelle avec sa phrase, une hausse n'en donne aucune", async () => {
    const site = await mkSite();
    const baisse = await mkAlert(site.id, {
      kind: "traffic_anomaly",
      dedupKey: `seo:traffic_anomaly:${site.id}:2026-12-02:clicks`,
      subject: "exemple.com",
      title: "Variation inhabituelle du trafic : 62 % de clics en moins qu'un mardi habituel (2 décembre)",
      severity: "critical",
      detail: JSON.stringify({ before: 120, after: 45, unit: "clics", note: "62 % de clics en moins qu'un mardi habituel." }),
    });
    const faible = await mkAlert(site.id, { kind: "traffic_anomaly", dedupKey: `seo:traffic_anomaly:${site.id}:2026-12-03:impressions`, subject: "exemple.com", severity: "warning" });
    await mkAlert(site.id, {
      kind: "traffic_anomaly",
      dedupKey: `seo:traffic_anomaly:${site.id}:2026-12-04:clicks`,
      subject: "exemple.com",
      title: "Variation inhabituelle du trafic : 80 % de clics en plus qu'un jeudi habituel (4 décembre)",
      severity: "info",
      detail: JSON.stringify({ before: 100, after: 180, unit: "clics", note: "80 % de clics en plus qu'un jeudi habituel." }),
    });

    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.candidates.map((c) => c.sourceRef).sort()).toEqual([baisse.id, faible.id].sort()); // la hausse (info) est écartée
    const c = r.candidates.find((x) => x.sourceRef === baisse.id)!;
    expect(c.kind).toBe("EXTERNAL_MANUAL");
    expect(c.priority).toBe("HIGH");
    expect(c.detail).toBe(
      "Le 2 décembre, le trafic de exemple.com a baissé de façon inhabituelle (62 % de clics en moins qu'un mardi habituel) : vérifiez si c'est ponctuel (panne, indexation, changement de site) avant d'agir.",
    );
    expect(c.detail).not.toContain("personnalisée");
    expect(c.rationale).toBe("Avant : 120 clics ; après : 45 clics");
    expect(r.candidates.find((x) => x.sourceRef === faible.id)!.detail).toContain("Le 3 décembre, le trafic de exemple.com a baissé");

    // Une hausse seule : rien à lire, y compris avec `since`.
    await db.prisma.seoAlert.deleteMany({ where: { id: { in: [baisse.id, faible.id] } } });
    expect((await mod.collecteAlertes(ctxOf(site.id))).candidates).toEqual([]);
    expect(await mod.collecteAlertes(ctxOf(site.id, { since: T1 }))).toEqual({ source: "ALERT", unchanged: true, candidates: [] });
  });

  it("page non indexée : la phrase reprend la cause et la première vérification du détail ; une ancienne alerte reste générale", async () => {
    const site = await mkSite();
    const { buildIndexationCandidates } = await import("@/lib/seo/alerts/indexation-eval");
    const { summarizeIndexation } = await import("@/lib/seo/indexation/status");
    const status = summarizeIndexation({
      siteId: site.id,
      domain: "exemple.com",
      now: T2,
      inspections: [
        {
          finishedAt: T1,
          result: JSON.stringify({ url: "https://exemple.com/", version: "GOOGLE_INDEXED_SNAPSHOT", verdict: "NEUTRAL", coverageState: "Exclue par la balise « noindex »", indexingState: "BLOCKED_BY_META_TAG" }),
        },
      ],
    });
    const [candidate] = buildIndexationCandidates({ siteId: site.id, status, openAlerts: [] }).candidates;
    const avec = await mkAlert(site.id, {
      kind: "page_not_indexed",
      subject: candidate.subject,
      title: candidate.title,
      severity: candidate.severity,
      detail: JSON.stringify(candidate.detail),
    });
    const ancienne = await mkAlert(site.id, {
      kind: "page_not_indexed",
      subject: "https://exemple.com/tarifs",
      severity: "critical",
      detail: JSON.stringify({ page: "https://exemple.com/tarifs", note: "Aucun passage du robot de Google connu." }),
    });

    const r = await mod.collecteAlertes(ctxOf(site.id));
    const c = r.candidates.find((x) => x.sourceRef === avec.id)!;
    expect(c.detail).toBe(
      "Google exclut la page https://exemple.com/ de son index (cause : la page demande à ne pas être indexée (consigne « noindex »)). À vérifier d'abord : Retirer la consigne « noindex » de la page d’accueil : balise « robots » dans le code de la page, ou en-tête « X-Robots-Tag » envoyé par le serveur.",
    );
    expect(c.detail).not.toContain("demandez l'indexation");
    expect(c.priority).toBe("HIGH");
    const old = r.candidates.find((x) => x.sourceRef === ancienne.id)!;
    expect(old.detail).toContain("Google exclut la page https://exemple.com/tarifs de son index : ouvrez le détail de l'indexation pour en connaître la cause");
    expect(old.detail).not.toContain("demandez l'indexation");
  });

  it("contentKind : brouillon WordPress quand le site a une connexion WordPress", async () => {
    const site = await mkSite();
    const a = await mkAlert(site.id, { kind: "leave_top10", subject: "mot", title: "Sortie" });
    const b = await mkAlert(site.id, { kind: "new_blocking_issue", subject: "page-http-4xx", title: "Problème" });
    const r = await mod.collecteAlertes(ctxOf(site.id, {}, { hasWordPress: true }));
    expect(r.candidates.find((x) => x.sourceRef === a.id)!.kind).toBe("WORDPRESS_DRAFT");
    expect(r.candidates.find((x) => x.sourceRef === b.id)!.kind).toBe("CODE");
  });

  it("ignore les alertes résolues, le récapitulatif et celles d'un autre site", async () => {
    const site = await mkSite();
    const autre = await mkSite("autre.com");
    await mkAlert(site.id, { status: "RESOLVED", resolvedAt: T1 });
    await mkAlert(site.id, { kind: "digest", title: "Récapitulatif" });
    await mkAlert(autre.id);
    const gardee = await mkAlert(site.id);
    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.candidates.map((c) => c.sourceRef)).toEqual([gardee.id]);
  });

  it("détail illisible : rationale vide, pas d'erreur", async () => {
    const site = await mkSite();
    await mkAlert(site.id, { detail: "{pas du json" });
    const r = await mod.collecteAlertes(ctxOf(site.id));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].rationale).toBe("");
  });

  it("site sans alerte : aucune candidate", async () => {
    const site = await mkSite();
    expect(await mod.collecteAlertes(ctxOf(site.id))).toEqual({ source: "ALERT", unchanged: false, candidates: [] });
  });

  it("clés stables entre deux lectures et après une mise à jour de l'alerte", async () => {
    const site = await mkSite();
    const al = await mkAlert(site.id);
    const a = await mod.collecteAlertes(ctxOf(site.id));
    const b = await mod.collecteAlertes(ctxOf(site.id));
    expect(b.candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));
    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T2, status: "SEEN" } });
    const c = await mod.collecteAlertes(ctxOf(site.id));
    expect(c.candidates.map((x) => x.key)).toEqual(a.candidates.map((x) => x.key));
  });

  it("since : inchangé quand rien n'a bougé, relu après vue, nouveauté ou résolution", async () => {
    const site = await mkSite();
    const al = await mkAlert(site.id, { firstSeenAt: T0, lastSeenAt: T0 });
    const rien = await mod.collecteAlertes(ctxOf(site.id, { since: T1 }));
    expect(rien).toEqual({ source: "ALERT", unchanged: true, candidates: [] });

    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T2 } });
    expect((await mod.collecteAlertes(ctxOf(site.id, { since: T1 }))).unchanged).toBe(false);

    await db.prisma.seoAlert.update({ where: { id: al.id }, data: { lastSeenAt: T0, status: "RESOLVED", resolvedAt: T2 } });
    const resolue = await mod.collecteAlertes(ctxOf(site.id, { since: T1 }));
    expect(resolue.unchanged).toBe(false);
    expect(resolue.candidates).toEqual([]);

    await mkAlert(site.id, { firstSeenAt: T2, lastSeenAt: T0 });
    expect((await mod.collecteAlertes(ctxOf(site.id, { since: T1 }))).candidates).toHaveLength(1);
  });

  it("ignore les alertes dont le type est désactivé dans SeoSiteAlertSettings (et réévalue si les réglages changent après since)", async () => {
    const site = await mkSite();
    const keepDrop = await mkAlert(site.id, { kind: "position_drop", title: "Chute active" });
    await mkAlert(site.id, { kind: "leave_top10", title: "Sortie coupée" });
    await mkAlert(site.id, { kind: "page_error", title: "Erreur page coupée" });
    await mkAlert(site.id, { kind: "page_not_indexed", title: "Non indexée coupée" });
    await mkAlert(site.id, { kind: "traffic_drop", title: "Trafic coupé" });
    await mkAlert(site.id, { kind: "traffic_anomaly", title: "Anomalie coupée", severity: "warning" });

    await db.prisma.seoSiteAlertSettings.create({
      data: { siteId: site.id, leaveTop10: false, pageError: false, trafficDrop: false, updatedAt: T2 },
    });

    // Même avec since = T1 (alertes antérieures à T0), la modification des réglages à T2 force la relecture.
    const filtered = await mod.collecteAlertes(ctxOf(site.id, { since: T1 }));
    expect(filtered.unchanged).toBe(false);
    expect(filtered.candidates.map((c) => c.sourceRef)).toEqual([keepDrop.id]);

    // Interrupteur global coupé : aucune candidate.
    await db.prisma.seoSiteAlertSettings.update({ where: { siteId: site.id }, data: { enabled: false } });
    const disabledAll = await mod.collecteAlertes(ctxOf(site.id));
    expect(disabledAll.unchanged).toBe(false);
    expect(disabledAll.candidates).toEqual([]);
  });
});
