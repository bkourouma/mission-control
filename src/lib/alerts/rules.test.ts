import { describe, expect, it } from "vitest";
import {
  cardBlockedAlert,
  cardDueSoonAlert,
  cardOverdueAlert,
  ciFailedAlerts,
  composeDigest,
  digestDueAt,
  dueSoonAlerts,
  emailAlert,
  inQuietHours,
  isDigestDue,
  isoWeekKey,
  isValidTime,
  morningDigestAlert,
  projectStaleAlert,
  repoCiFailedAlert,
  staleAlerts,
  taskErrorAlert,
  tomorrowYmd,
  vpsOfflineAlert,
  type DueCard,
  type PendingAlert,
} from "@/lib/alerts/rules";
import type { ProjectSummaryDto, RepoDto } from "@/lib/types";

const at = (h: number, m = 0) => new Date(2026, 5, 15, h, m); // 15 juin 2026, heure locale

describe("inQuietHours", () => {
  it("plage qui passe minuit (22:00 → 07:00)", () => {
    expect(inQuietHours(at(23, 30), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(at(3), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(at(22, 0), "22:00", "07:00")).toBe(true); // début inclus
    expect(inQuietHours(at(7, 0), "22:00", "07:00")).toBe(false); // fin exclue
    expect(inQuietHours(at(12), "22:00", "07:00")).toBe(false);
  });
  it("plage dans la même journée (13:00 → 14:30)", () => {
    expect(inQuietHours(at(13, 45), "13:00", "14:30")).toBe(true);
    expect(inQuietHours(at(14, 30), "13:00", "14:30")).toBe(false);
    expect(inQuietHours(at(9), "13:00", "14:30")).toBe(false);
  });
  it("début = fin : aucune plage", () => {
    expect(inQuietHours(at(3), "08:00", "08:00")).toBe(false);
  });
  it("valide le format HH:MM", () => {
    expect(isValidTime("07:00")).toBe(true);
    expect(isValidTime("24:00")).toBe(false);
    expect(isValidTime("7:00")).toBe(false);
  });
});

describe("rédaction des alertes", () => {
  it("email urgent : expéditeur, objet, résumé, compte et lien direct", () => {
    const a = emailAlert({ id: "e1", priority: "URGENT", from: "Awa Diallo", subject: "URGENT : devis", summary: "Le client attend.", account: "Gmail Pro", appUrl: "https://mc.exemple.com/" });
    expect(a.key).toBe("email:e1");
    expect(a.text).toContain("🔴 Email URGENT — Awa Diallo");
    expect(a.text).toContain("« URGENT : devis »");
    expect(a.text).toContain("(Gmail Pro) https://mc.exemple.com/inbox?open=e1");
  });
  it("email important (HIGH) a son propre en-tête", () => {
    expect(emailAlert({ id: "e2", priority: "HIGH", from: "x", subject: "s", summary: "", account: "a", appUrl: "http://l" }).text).toContain("🟠 Email important");
  });
  it("la clé d'une tâche bloquée change avec le motif (nouveau motif = nouvelle alerte)", () => {
    const base = { id: "c1", title: "Paiement", project: "Boutique", appUrl: "http://l", projectId: "p1" };
    expect(cardBlockedAlert({ ...base, blocker: "API" }).key).not.toBe(cardBlockedAlert({ ...base, blocker: "Contrat" }).key);
    expect(cardBlockedAlert({ ...base, blocker: "API" }).text).toContain("Motif : API");
  });
  it("tâche en retard : date au format français, clé par échéance", () => {
    const a = cardOverdueAlert({ id: "c2", title: "Livrer", project: "P", dueDay: "2026-06-10", appUrl: "http://l", projectId: "p1" });
    expect(a.text).toContain("échéance 10/06/2026");
    expect(a.key).toBe("card-overdue:c2:2026-06-10");
  });
  it("échec OpenClaw et VPS hors ligne", () => {
    expect(taskErrorAlert({ id: "t1", name: "Relances", message: "429" }).text).toBe("❌ OpenClaw — échec : Relances\n429");
    expect(vpsOfflineAlert({ heartbeatId: "h1", silentMinutes: 12 }).text).toContain("depuis 12 min");
  });
  it("tronque les textes trop longs", () => {
    const a = emailAlert({ id: "e3", priority: "URGENT", from: "x", subject: "s".repeat(300), summary: "r".repeat(500), account: "a", appUrl: "http://l" });
    expect(a.text.length).toBeLessThan(450);
  });
});

describe("composeDigest", () => {
  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, kind: "email" as const, text: `ligne ${i}\nsuite` }));
  it("une alerte seule est envoyée telle quelle", () => {
    expect(composeDigest(mk(1), "http://l")).toBe("ligne 0\nsuite");
  });
  it("plusieurs alertes : un seul message avec un titre et une ligne chacune", () => {
    const t = composeDigest(mk(3), "https://mc.exemple.com/");
    expect(t).toContain("⚠️ 3 alertes — Mission Control");
    expect(t).toContain("• ligne 0\n• ligne 1\n• ligne 2");
    expect(t).not.toContain("suite");
    expect(t.endsWith("https://mc.exemple.com/")).toBe(true);
  });
  it("une alerte SEO a sa section, après YouTube et avant « À venir », et n'est pas un résumé en tête", () => {
    const t = composeDigest(
      [
        { key: "a", kind: "card-due-soon", text: "échéance" },
        { key: "b", kind: "seo", text: "chute de position" },
        { key: "c", kind: "youtube", text: "vidéo" },
      ],
      "http://l",
    );
    expect(t).toContain("🔎 SEO\n• chute de position");
    expect(t.indexOf("📺 YouTube")).toBeLessThan(t.indexOf("🔎 SEO"));
    expect(t.indexOf("🔎 SEO")).toBeLessThan(t.indexOf("📅 À venir"));
    expect(composeDigest([{ key: "b", kind: "seo", text: "seule" }], "http://l")).toBe("seule");
    const avecResume = composeDigest(
      [
        { key: "b", kind: "seo", text: "chute" },
        { key: "d", kind: "digest", text: "Bonjour" },
        { key: "e", kind: "card-due-soon", text: "échéance" },
      ],
      "http://l",
    );
    expect(avecResume.indexOf("Bonjour")).toBeLessThan(avecResume.indexOf("🔎 SEO"));
  });
  it("alertes Autopilote groupées : lien du journal en pied, absent sinon", () => {
    const auto = (i: number) => ({ key: `a${i}`, kind: "seo-autopilot" as const, text: `🟠 Alpha — CI en échec — « Titre ${i} »\nPR : x\nlien` });
    const t = composeDigest([auto(1), auto(2)], "https://mc.exemple.com/");
    expect(t).toContain("• 🟠 Alpha — CI en échec — « Titre 1 »");
    expect(t).toContain("Détails : https://mc.exemple.com/seo/autopilote");
    expect(t).not.toContain("PR : x");
    expect(composeDigest(mk(3), "https://mc.exemple.com/")).not.toContain("/seo/autopilote");
    const avecResume = composeDigest([{ key: "d", kind: "digest", text: "Bonjour" }, auto(1)], "https://mc.exemple.com/");
    expect(avecResume).toContain("Détails : https://mc.exemple.com/seo/autopilote");
  });
  it("au-delà de 8 : « … et N autres »", () => {
    const t = composeDigest(mk(11), "http://l");
    expect(t).toContain("• ligne 7");
    expect(t).not.toContain("• ligne 8");
    expect(t).toContain("… et 3 autres");
  });
});

// ── Nouvelles règles ──────────────────────────────────────────

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 1, 9, 30); // jeudi 1er octobre 2026, 09:30 locale
const ago = (days: number, from = NOW) => new Date(from.getTime() - days * DAY).toISOString();

const repo = (o: Partial<RepoDto> = {}): RepoDto => ({
  id: "r1",
  fullName: "bkourouma/immotopia",
  url: "https://github.com/bkourouma/immotopia",
  defaultBranch: "main",
  lastCommit: { sha: "a1b2c3d", message: "Corrige le login\n\nDétails…", author: "Baba", at: ago(1) },
  commits7d: 3,
  openPrs: 0,
  ci: { status: "SUCCESS", url: null },
  syncedAt: ago(0.01),
  ...o,
});
const project = (o: Partial<ProjectSummaryDto> = {}): ProjectSummaryDto => ({
  id: "p1",
  name: "Immotopia",
  description: null,
  status: "ACTIVE",
  color: "#6366f1",
  progress: 40,
  counts: { TODO: 1, DOING: 1, BLOCKED: 0, DONE: 2 },
  overdue: 0,
  blockers: [],
  repos: [repo()],
  lastCommitAt: ago(1),
  updatedAt: ago(1),
  ...o,
});

describe("isoWeekKey", () => {
  it("semaine ISO d'un jour ordinaire", () => {
    expect(isoWeekKey(new Date(2026, 9, 1))).toBe("2026-W40");
    expect(isoWeekKey(new Date(2026, 0, 1))).toBe("2026-W01"); // jeudi : la semaine 1 le contient
  });
  it("le lundi ouvre la semaine, le dimanche la clôt", () => {
    expect(isoWeekKey(new Date(2026, 9, 5))).toBe("2026-W41"); // lundi
    expect(isoWeekKey(new Date(2026, 9, 4))).toBe("2026-W40"); // dimanche
    expect(isoWeekKey(new Date(2026, 9, 4, 23, 59))).toBe("2026-W40");
  });
  it("à cheval sur deux années", () => {
    expect(isoWeekKey(new Date(2026, 11, 31))).toBe("2026-W53");
    expect(isoWeekKey(new Date(2027, 0, 1))).toBe("2026-W53");
    expect(isoWeekKey(new Date(2027, 0, 4))).toBe("2027-W01");
    expect(isoWeekKey(new Date(2024, 11, 30))).toBe("2025-W01");
    expect(isoWeekKey(new Date(2021, 0, 3))).toBe("2020-W53");
  });
});

describe("tomorrowYmd", () => {
  it("jour calendaire local suivant, y compris fin de mois et d'année", () => {
    expect(tomorrowYmd(new Date(2026, 9, 1, 23, 59))).toBe("2026-10-02");
    expect(tomorrowYmd(new Date(2026, 0, 31, 0, 1))).toBe("2026-02-01");
    expect(tomorrowYmd(new Date(2026, 11, 31, 12))).toBe("2027-01-01");
    expect(tomorrowYmd(new Date(2028, 1, 28, 12))).toBe("2028-02-29"); // année bissextile
  });
});

describe("CI en échec", () => {
  const failing = (o: Partial<RepoDto> = {}) => repo({ ci: { status: "FAILURE", url: "https://github.com/x/y/actions/runs/9" }, ...o });
  const opts = { since: new Date(NOW.getTime() - 12 * 3_600_000), appUrl: "https://mc.exemple.com/" };

  it("message : projet, dépôt, titre du commit (sans le corps), lien de l'exécution", () => {
    const [a] = ciFailedAlerts([project({ repos: [failing()] })], opts);
    expect(a.kind).toBe("repo-ci");
    expect(a.text).toBe("🔴 CI en échec — Immotopia · immotopia\n« Corrige le login »\nhttps://github.com/x/y/actions/runs/9");
  });
  it("clé = dépôt + exécution CI, à défaut le commit : une alerte par échec, pas par passage", () => {
    expect(ciFailedAlerts([project({ repos: [failing()] })], opts)[0].key).toBe("repo-ci:r1:https://github.com/x/y/actions/runs/9");
    expect(ciFailedAlerts([project({ repos: [failing({ ci: { status: "FAILURE", url: null } })] })], opts)[0].key).toBe("repo-ci:r1:a1b2c3d");
    // Même échec relevé deux fois (syncedAt change) : même clé.
    const again = ciFailedAlerts([project({ repos: [failing({ syncedAt: new Date(NOW.getTime() - 1000).toISOString() })] })], opts)[0];
    expect(again.key).toBe(ciFailedAlerts([project({ repos: [failing()] })], opts)[0].key);
    // Nouvel échec (autre exécution) : nouvelle clé.
    expect(ciFailedAlerts([project({ repos: [failing({ ci: { status: "FAILURE", url: "https://github.com/x/y/actions/runs/10" } })] })], opts)[0].key).not.toBe(again.key);
  });
  it("sans lien d'exécution, renvoie vers la page du projet", () => {
    const [a] = ciFailedAlerts([project({ repos: [failing({ ci: { status: "FAILURE", url: null } })] })], opts);
    expect(a.text.endsWith("https://mc.exemple.com/projects/p1")).toBe(true);
  });
  it("ignore : CI verte, relevé trop ancien ou antérieur à l'activation, projet en pause / terminé / démo", () => {
    expect(ciFailedAlerts([project({ repos: [repo()] })], opts)).toHaveLength(0);
    expect(ciFailedAlerts([project({ repos: [failing({ syncedAt: ago(0.6) })] })], opts)).toHaveLength(0); // 14 h
    expect(ciFailedAlerts([project({ repos: [failing({ syncedAt: null })] })], opts)).toHaveLength(0);
    expect(ciFailedAlerts([project({ repos: [failing({ syncedAt: ago(0.05) })] })], { ...opts, since: new Date(NOW.getTime() - 60_000) })).toHaveLength(0);
    for (const o of [{ status: "PAUSED" as const }, { status: "DONE" as const }, { name: "Boutique (démo)" }]) {
      expect(ciFailedAlerts([project({ ...o, repos: [failing()] })], opts)).toHaveLength(0);
    }
  });
  it("une alerte par dépôt en échec", () => {
    const r2 = failing({ id: "r2", fullName: "bkourouma/api", ci: { status: "FAILURE", url: null } });
    expect(ciFailedAlerts([project({ repos: [failing(), r2] })], opts).map((a) => a.key)).toEqual(["repo-ci:r1:https://github.com/x/y/actions/runs/9", "repo-ci:r2:a1b2c3d"]);
  });
  it("repoCiFailedAlert tolère un commit inconnu", () => {
    const a = repoCiFailedAlert({ repoId: "r9", repo: "o/d", project: "P", projectId: "p", commitMessage: null, commitSha: null, ciUrl: null, appUrl: "http://l" });
    expect(a.key).toBe("repo-ci:r9:inconnu");
    expect(a.text).toBe("🔴 CI en échec — P · d\nhttp://l/projects/p");
  });
});

describe("projet sans activité", () => {
  const opts = { now: NOW, enabledSince: new Date(NOW.getTime() - 30 * DAY), appUrl: "https://mc.exemple.com" };
  const quiet = (days: number, o: Partial<ProjectSummaryDto> = {}) =>
    project({ lastCommitAt: ago(days), repos: [repo({ lastCommit: { sha: "z", message: "Dernier commit", author: null, at: ago(days) } })], ...o });

  it("alerte au-delà de 7 jours, avec le nombre de jours et le dernier commit", () => {
    const [a] = staleAlerts([quiet(10)], opts);
    expect(a.kind).toBe("project-stale");
    expect(a.text).toBe("💤 Sans activité — Immotopia : aucun commit depuis 10 j\nDernier : « Dernier commit »\nhttps://mc.exemple.com/projects/p1");
  });
  it("pas d'alerte à 7 jours pile ni quand le projet est actif", () => {
    expect(staleAlerts([quiet(7)], opts)).toHaveLength(0);
    expect(staleAlerts([quiet(2)], opts)).toHaveLength(0);
  });
  it("clé = projet + semaine ISO : au plus une alerte par semaine", () => {
    expect(staleAlerts([quiet(10)], opts)[0].key).toBe("project-stale:p1:2026-W40");
    const later = new Date(2026, 9, 4, 20); // dimanche, même semaine
    expect(staleAlerts([quiet(13)], { ...opts, now: later })[0].key).toBe("project-stale:p1:2026-W40");
    const next = new Date(2026, 9, 5, 9); // lundi suivant
    expect(staleAlerts([quiet(14)], { ...opts, now: next })[0].key).toBe("project-stale:p1:2026-W41");
  });
  it("exige des dépôts relevés et un commit connu", () => {
    expect(staleAlerts([quiet(10, { lastCommitAt: null })], opts)).toHaveLength(0);
    expect(staleAlerts([quiet(10, { repos: [repo({ syncedAt: null })] })], opts)).toHaveLength(0);
    expect(staleAlerts([quiet(10, { repos: [] })], opts)).toHaveLength(0);
  });
  it("ignore pause / terminé / démo", () => {
    for (const o of [{ status: "PAUSED" as const }, { status: "DONE" as const }, { name: "Démo (démo)" }]) expect(staleAlerts([quiet(10, o)], opts)).toHaveLength(0);
  });
  it("depuis l'activation : un projet déjà inactif avant l'activation n'alerte pas, un projet devenu inactif après si", () => {
    const enabled = new Date(NOW.getTime() - 2 * DAY);
    expect(staleAlerts([quiet(20)], { ...opts, enabledSince: enabled })).toHaveLength(0); // inactif depuis le 11 sept.
    expect(staleAlerts([quiet(8)], { ...opts, enabledSince: enabled })).toHaveLength(1); // a franchi les 7 j hier
    expect(staleAlerts([quiet(20)], { ...opts, enabledSince: null })).toHaveLength(1);
  });
  it("projectStaleAlert sans commit connu : pas de ligne « Dernier »", () => {
    expect(projectStaleAlert({ projectId: "p", project: "P", days: 9, commitMessage: null, week: "2026-W40", appUrl: "http://l" }).text).toBe("💤 Sans activité — P : aucun commit depuis 9 j\nhttp://l/projects/p");
  });
});

describe("rappel de la veille", () => {
  const card = (o: Partial<DueCard> = {}): DueCard => ({
    id: "c1",
    title: "Livrer la maquette",
    status: "DOING",
    dueDate: new Date("2026-10-02T00:00:00Z"),
    projectId: "p1",
    project: "Immotopia",
    ...o,
  });
  const o = { now: NOW, appUrl: "https://mc.exemple.com" };

  it("échéance demain : message et clé par jour d'échéance", () => {
    const [a] = dueSoonAlerts([card()], o);
    expect(a.kind).toBe("card-due-soon");
    expect(a.key).toBe("card-due-soon:c1:2026-10-02");
    expect(a.text).toBe("📅 Échéance demain — « Livrer la maquette » (Immotopia), 02/10/2026\nhttps://mc.exemple.com/projects/p1");
  });
  it("ignore aujourd'hui, après-demain, hier, sans échéance et les cartes terminées", () => {
    expect(
      dueSoonAlerts(
        [card({ dueDate: new Date("2026-10-01T00:00:00Z") }), card({ dueDate: new Date("2026-10-03T00:00:00Z") }), card({ dueDate: new Date("2026-09-30T00:00:00Z") }), card({ dueDate: null }), card({ status: "DONE" })],
        o,
      ),
    ).toHaveLength(0);
  });
  it("« demain » se lit sur le jour calendaire local, pas sur 24 h glissantes", () => {
    expect(dueSoonAlerts([card()], { ...o, now: new Date(2026, 9, 1, 0, 5) })).toHaveLength(1);
    expect(dueSoonAlerts([card()], { ...o, now: new Date(2026, 9, 1, 23, 55) })).toHaveLength(1);
    expect(dueSoonAlerts([card()], { ...o, now: new Date(2026, 9, 2, 0, 5) })).toHaveLength(0); // le jour J : plus un rappel de veille
  });
  it("cardDueSoonAlert tronque un titre trop long", () => {
    expect(cardDueSoonAlert({ id: "c", title: "t".repeat(300), project: "P", dueDay: "2026-10-02", appUrl: "http://l", projectId: "p" }).text.length).toBeLessThan(200);
  });
});

describe("résumé du matin : moment d'envoi", () => {
  const since = new Date(2026, 8, 1);
  it("digestDueAt : aujourd'hui à l'heure réglée", () => {
    expect(digestDueAt(new Date(2026, 9, 1, 15), "08:00")).toEqual(new Date(2026, 9, 1, 8, 0));
    expect(digestDueAt(new Date(2026, 9, 1, 3), "07:45")).toEqual(new Date(2026, 9, 1, 7, 45));
  });
  it("pas avant l'heure, oui dès l'heure", () => {
    expect(isDigestDue(new Date(2026, 9, 1, 7, 59), "08:00", since)).toBe(false);
    expect(isDigestDue(new Date(2026, 9, 1, 8, 0), "08:00", since)).toBe(true);
    expect(isDigestDue(new Date(2026, 9, 1, 11, 0), "08:00", since)).toBe(true);
  });
  it("jamais plus de 12 h après l'heure, et ne rattrape pas la veille", () => {
    expect(isDigestDue(new Date(2026, 9, 1, 19, 59), "08:00", since)).toBe(true);
    expect(isDigestDue(new Date(2026, 9, 1, 20, 0), "08:00", since)).toBe(false);
    // 06:00 le lendemain : l'heure d'aujourd'hui (08:00) n'est pas atteinte ; le résumé d'hier n'est pas rattrapé.
    expect(isDigestDue(new Date(2026, 9, 2, 6, 0), "08:00", since)).toBe(false);
    expect(isDigestDue(new Date(2026, 9, 2, 0, 1), "23:30", since)).toBe(false);
  });
  it("pas de résumé dont l'heure précède l'activation", () => {
    expect(isDigestDue(new Date(2026, 9, 1, 9, 0), "08:00", new Date(2026, 9, 1, 8, 30))).toBe(false); // activé à 08:30
    expect(isDigestDue(new Date(2026, 9, 1, 8, 5), "08:00", new Date(2026, 9, 1, 7, 50))).toBe(true);
    expect(isDigestDue(new Date(2026, 9, 1, 9, 0), "08:00", null)).toBe(true);
  });
});

describe("résumé du matin : alerte", () => {
  const o = { now: new Date(2026, 9, 1, 8, 1), appUrl: "https://mc.exemple.com", digestTime: "08:00", enabledSince: new Date(2026, 8, 1) };
  it("clé par jour local, texte = résumé des projets", () => {
    const a = morningDigestAlert([project({ name: "Immotopia" })], o) as PendingAlert;
    expect(a.kind).toBe("digest");
    expect(a.key).toBe("digest:2026-10-01");
    expect(a.text).toContain("☀️ Bonjour — le point du matin");
    expect(a.text).toContain("Immotopia");
  });
  it("envoyé même quand tout va bien, mais pas sans projet actif (ni avec seulement démo / pause)", () => {
    expect(morningDigestAlert([project()], o)).not.toBeNull();
    expect(morningDigestAlert([], o)).toBeNull();
    expect(morningDigestAlert([project({ name: "Boutique (démo)" }), project({ id: "p2", status: "PAUSED" }), project({ id: "p3", status: "DONE" })], o)).toBeNull();
  });
  it("rien avant l'heure ; heures calmes laissées au moteur (la fenêtre du jour reste ouverte jusqu'à 12 h)", () => {
    expect(morningDigestAlert([project()], { ...o, now: new Date(2026, 9, 1, 7, 0) })).toBeNull();
    // 06:00 réglé, plage calme jusqu'à 07:00 : à 07:05 le résumé du jour est encore dû, avec la clé du jour.
    const a = morningDigestAlert([project()], { ...o, digestTime: "06:00", now: new Date(2026, 9, 1, 7, 5) });
    expect(a?.key).toBe("digest:2026-10-01");
    expect(inQuietHours(new Date(2026, 9, 1, 6, 30), "22:00", "07:00")).toBe(true);
  });
});

describe("composeDigest : sections et résumé du matin", () => {
  const al = (kind: PendingAlert["kind"], i: number): PendingAlert => ({ key: `${kind}${i}`, kind, text: `ligne ${kind} ${i}\nsuite` });

  it("une seule section : pas d'intitulé (comportement historique)", () => {
    const t = composeDigest([al("email", 0), al("card-blocked", 1)], "http://l");
    expect(t).toBe("⚠️ 2 alertes — Mission Control\n\n• ligne email 0\n• ligne card-blocked 1\n\nhttp://l/");
  });
  it("plusieurs sections : Urgent, Code, À venir, dans cet ordre", () => {
    const t = composeDigest([al("card-due-soon", 0), al("repo-ci", 1), al("email", 2), al("project-stale", 3)], "http://l");
    expect(t).toBe("⚠️ 4 alertes — Mission Control\n\n🚨 Urgent\n• ligne email 2\n\n💻 Code\n• ligne repo-ci 1\n• ligne project-stale 3\n\n📅 À venir\n• ligne card-due-soon 0\n\nhttp://l/");
  });
  it("plafonne à 8 lignes toutes sections confondues", () => {
    const t = composeDigest([...Array.from({ length: 6 }, (_, i) => al("email", i)), ...Array.from({ length: 5 }, (_, i) => al("repo-ci", i))], "http://l");
    expect(t.match(/^• /gm)).toHaveLength(8);
    expect(t).toContain("… et 3 autres");
    expect(t).toContain("💻 Code");
  });
  it("le résumé du matin seul est envoyé tel quel", () => {
    const d: PendingAlert = { key: "digest:2026-10-01", kind: "digest", text: "☀️ Bonjour\n🗂️ 2 projets actifs" };
    expect(composeDigest([d], "http://l")).toBe(d.text);
  });
  it("résumé du matin + alertes : le résumé d'abord, puis « À signaler aussi » avec les alertes en sections", () => {
    const d: PendingAlert = { key: "digest:2026-10-01", kind: "digest", text: "☀️ Bonjour\n🗂️ 2 projets actifs" };
    const t = composeDigest([al("email", 0), d, al("repo-ci", 1)], "http://l");
    expect(t.startsWith("☀️ Bonjour\n🗂️ 2 projets actifs\n\n⚠️ À signaler aussi :\n")).toBe(true);
    expect(t).toContain("🚨 Urgent\n• ligne email 0\n\n💻 Code\n• ligne repo-ci 1");
    expect(t).not.toContain("suite");
  });
  it("une alerte seule d'un nouveau type est envoyée telle quelle", () => {
    expect(composeDigest([al("repo-ci", 0)], "http://l")).toBe("ligne repo-ci 0\nsuite");
  });
});
