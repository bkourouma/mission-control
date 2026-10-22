import { describe, expect, it } from "vitest";
import { auditStartOffsetMinutes, DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import { FIXTURE_SETTINGS_FULL } from "./fixtures-settings";
import {
  buildUpdate,
  effectiveCredentialsAction,
  hasChanges,
  parseLines,
  parseNumber,
  redactSecrets,
  routeServerError,
  settingsToForm,
  staggerExplanation,
  startTimeLabel,
  validateForm,
  weekdayLabel,
  WEEKDAY_LABELS,
} from "./settings-logic";
import type { AuditFormValues } from "./settings-logic";

const base = () => settingsToForm(DEFAULT_AUDIT_SETTINGS);
const avec = (patch: Partial<AuditFormValues>): AuditFormValues => ({ ...base(), ...patch });

describe("parseLines", () => {
  it("retire les espaces, les lignes vides et les doublons", () => {
    expect(parseLines("  /a \r\n\n/b\n/a\n   \n")).toEqual(["/a", "/b"]);
    expect(parseLines("")).toEqual([]);
  });
});

describe("parseNumber", () => {
  it("renvoie NaN pour le vide et le non numérique", () => {
    expect(parseNumber("")).toBeNaN();
    expect(parseNumber("abc")).toBeNaN();
    expect(parseNumber(" 12 ")).toBe(12);
  });
});

describe("settingsToForm et buildUpdate", () => {
  it("n'envoie rien quand rien ne change", () => {
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, base(), "keep")).toEqual({});
    expect(buildUpdate(FIXTURE_SETTINGS_FULL, settingsToForm(FIXTURE_SETTINGS_FULL), "keep")).toEqual({});
  });

  it("n'envoie que les champs modifiés", () => {
    const u = buildUpdate(DEFAULT_AUDIT_SETTINGS, avec({ hour: "5", renderJs: true, excludeRules: "/panier/*\n/panier/*" }), "keep");
    expect(u).toEqual({ hour: 5, renderJs: true, excludeRules: ["/panier/*"] });
    expect(hasChanges(u)).toBe(true);
  });

  it("gère les identifiants : remplacer, effacer, garder", () => {
    const v = avec({ credUser: "u", credPassword: "p" });
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, v, "replace")).toEqual({ credentials: { utilisateur: "u", motDePasse: "p" } });
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, v, "clear")).toEqual({ credentials: null });
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, v, "keep")).toEqual({});
  });

  it("l'action réelle dépend de la présence d'identifiants", () => {
    expect(effectiveCredentialsAction(false, "keep", "", "")).toBe("keep");
    expect(effectiveCredentialsAction(false, "keep", "u", "")).toBe("replace");
    expect(effectiveCredentialsAction(true, "clear", "", "")).toBe("clear");
  });
});

describe("validateForm", () => {
  it("accepte les valeurs par défaut", () => {
    expect(validateForm(base())).toEqual({ ok: true, errors: {} });
  });

  it.each([
    ["99", false],
    ["100", true],
    ["10000", true],
    ["10001", false],
  ])("pages maximum %s -> valide : %s", (v, ok) => {
    const r = validateForm(avec({ maxPages: v }));
    expect(r.ok).toBe(ok);
    if (!ok) expect(r.errors.maxPages).toMatch(/entre 100 et 10\s000/);
  });

  it.each([
    ["0", false],
    ["1", true],
    ["5", true],
    ["6", false],
    ["", false],
    ["1,5", false],
  ])("requêtes par seconde %s -> valide : %s", (v, ok) => {
    const r = validateForm(avec({ requestsPerSecond: v }));
    expect(r.ok).toBe(ok);
    if (!ok) expect(r.errors.requestsPerSecond).toBeTruthy();
  });

  it("limite les pages de vitesse à 20", () => {
    const liste = (n: number) => Array.from({ length: n }, (_, i) => `https://exemple.com/p${i}`).join("\n");
    expect(validateForm(avec({ speedPages: liste(20) })).ok).toBe(true);
    const r = validateForm(avec({ speedPages: liste(21) }));
    expect(r.ok).toBe(false);
    expect(r.errors.speedPages).toMatch(/20 pages au plus/);
  });

  it("exige au moins une source", () => {
    const r = validateForm(avec({ sourceSite: false, sourceSitemap: false, sourceUrlList: false }));
    expect(r.ok).toBe(false);
    expect(r.errors.sources).toMatch(/au moins une source/);
  });

  it("exige des adresses valides quand la liste est activée", () => {
    expect(validateForm(avec({ sourceUrlList: true })).errors.urlList).toMatch(/au moins une adresse/);
    const r = validateForm(avec({ sourceUrlList: true, urlList: "https://exemple.com/a\nnon-valide" }));
    expect(r.errors.urlList).toMatch(/Ligne 2/);
    expect(validateForm(avec({ sourceUrlList: true, urlList: "https://exemple.com/a" })).ok).toBe(true);
  });

  it("vérifie les identifiants seulement quand on les remplace", () => {
    expect(validateForm(base(), "keep").ok).toBe(true);
    const r = validateForm(base(), "replace");
    expect(r.errors.credUser).toBeTruthy();
    expect(r.errors.credPassword).toBeTruthy();
    expect(validateForm(avec({ credUser: "u", credPassword: "p" }), "replace").ok).toBe(true);
  });

  it("rejette une heure hors bornes", () => {
    expect(validateForm(avec({ hour: "24" })).errors.hour).toBeTruthy();
    expect(validateForm(avec({ minute: "60" })).errors.minute).toBeTruthy();
  });
});

describe("libellés", () => {
  it("affiche l'heure d'Abidjan", () => {
    expect(startTimeLabel(2, 0)).toBe("02:00 (heure d'Abidjan, UTC)");
    expect(startTimeLabel(23, 5)).toBe("23:05 (heure d'Abidjan, UTC)");
  });

  it("explique l'échelonnement avec le décalage du site", () => {
    const n = auditStartOffsetMinutes("site-1");
    const t = staggerExplanation("site-1");
    expect(t).toContain("entre l'heure choisie et 59 minutes plus tard");
    expect(t).toContain(`${n} ${n > 1 ? "minutes" : "minute"} pour ce site`);
    expect(staggerExplanation()).not.toContain("pour ce site");
  });

  it("nomme les 7 jours", () => {
    expect(WEEKDAY_LABELS).toHaveLength(7);
    expect(weekdayLabel(1)).toBe("lundi");
    expect(weekdayLabel(7)).toBe("dimanche");
    expect(weekdayLabel(8)).toBe("");
  });

  it("masque les secrets dans un message", () => {
    expect(redactSecrets("échec pour hunter22", ["hunter22"])).toBe("échec pour •••");
    expect(redactSecrets("ok", [""])).toBe("ok");
  });
});

describe("points sensibles : identifiants et erreurs serveur", () => {
  it("ne préremplit jamais les identifiants, même quand le serveur en connaît", () => {
    const v = settingsToForm(FIXTURE_SETTINGS_FULL);
    expect(v.credUser).toBe("");
    expect(v.credPassword).toBe("");
  });

  it("l'effacement envoie credentials: null, le remplacement envoie {utilisateur, motDePasse}, garder n'envoie rien", () => {
    const v = avec({ credUser: "alice", credPassword: "s3cret!" });
    expect(buildUpdate(FIXTURE_SETTINGS_FULL, settingsToForm(FIXTURE_SETTINGS_FULL), "clear")).toEqual({ credentials: null });
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, v, "replace")).toMatchObject({ credentials: { utilisateur: "alice", motDePasse: "s3cret!" } });
    expect(buildUpdate(DEFAULT_AUDIT_SETTINGS, v, "keep")).toEqual({});
  });

  it("se resynchronise sur le DTO renvoyé : identifiants vidés, aucune mise à jour résiduelle", () => {
    const renvoye = { ...FIXTURE_SETTINGS_FULL, hour: 5 };
    const v = settingsToForm(renvoye);
    expect(v.hour).toBe("5");
    expect(v.credPassword).toBe("");
    expect(buildUpdate(renvoye, v, "keep")).toEqual({});
  });

  it("rattache les erreurs 400 au bon champ, sinon message général", () => {
    expect(routeServerError("Dans la liste d'adresses : https://a.fr n'appartient pas au domaine du site (b.fr).", []).field).toBe("urlList");
    expect(routeServerError("Dans la pages de vitesse : https://a.fr n'appartient pas au domaine du site (b.fr).", []).field).toBe("speedPages");
    expect(routeServerError("Choisissez au moins une source d'exploration : le site, le sitemap ou une liste d'adresses.", []).field).toBe("sources");
    expect(routeServerError("Indiquez au moins une adresse dans la liste, ou désactivez cette source.", []).field).toBe("urlList");
    expect(routeServerError("Site introuvable.", []).field).toBeNull();
  });

  it("masque les identifiants saisis dans le message d'erreur", () => {
    const r = routeServerError("Échec avec alice / s3cret!", ["s3cret!", "alice"]);
    expect(r.message).toBe("Échec avec ••• / •••");
  });
});
