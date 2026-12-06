import { describe, expect, it } from "vitest";
import { BRIEF_MIN_RELIABLE_PAGES, classifyReadFailure, fragileMessage, pageStatusLabel, readingSummary } from "./brief-reading";
import type { BriefPageState } from "./types";

describe("classifyReadFailure (raisons du lecteur de pages)", () => {
  it.each([
    ["La page répond avec une erreur (statut 403).", "refused"],
    ["La page répond avec une erreur (statut 429).", "refused"],
    ["La page a répondu 403.", "refused"],
    ["Délai dépassé : la page n'a pas répondu à temps.", "timeout"],
    ["La page répond avec une erreur (statut 404).", "http_error"],
    ["La page répond avec une erreur (statut 503).", "http_error"],
    ["Page non HTML (type application/pdf) : seul le texte des pages web est lu.", "not_html"],
    ["Page sans texte exploitable : contenu chargé par JavaScript ?", "no_text"],
    ["Nom de domaine introuvable.", "unreachable"],
    ["Connexion impossible au site.", "unreachable"],
    ["Certificat HTTPS invalide : chaîne de certification incomplète.", "unreachable"],
    ["Connexion interrompue pendant la lecture de la page.", "unreachable"],
    ["Adresse refusée : elle pointe vers un réseau non public.", "rejected"],
    ["Trop de redirections (plus de 4).", "rejected"],
    ["Boucle de redirections.", "rejected"],
    ["Lecture impossible : erreur inattendue.", "other"],
  ] as const)("%s → %s", (reason, issue) => {
    expect(classifyReadFailure(reason)).toBe(issue);
  });
});

const read = (n: number): BriefPageState => ({ url: `https://lu${n}.ci/`, position: n, status: "read" });
const failed = (n: number, issue: BriefPageState["issue"]): BriefPageState => ({ url: `https://ko${n}.ci/`, position: n, status: "failed", issue, reason: "x" });

describe("readingSummary", () => {
  it("« 1 page lue sur 9 : 5 refusées par le site, 3 hors délai »", () => {
    const pages = [read(1), ...[2, 3, 4, 5, 6].map((n) => failed(n, "refused")), ...[7, 8, 9].map((n) => failed(n, "timeout"))];
    expect(readingSummary({ pages })).toBe("1 page lue sur 9 : 5 refusées par le site, 3 hors délai");
  });

  it("pages hors sujet et page du site lui-même (hors total)", () => {
    const pages: BriefPageState[] = [
      read(1),
      read(2),
      { url: "https://hs.ci/", position: 3, status: "off_topic", issue: "off_topic" },
      { url: "https://moi.ci/", position: 4, status: "skipped", issue: "own_site" },
    ];
    expect(readingSummary({ pages })).toBe("2 pages lues sur 3 : 1 lue mais écartée (hors sujet), 1 ignorée (votre site)");
  });

  it("aucun résultat", () => {
    expect(readingSummary({ pages: [] })).toBe("Aucun résultat organique relevé");
  });
});

describe("fragileMessage", () => {
  it("rien quand le brief repose sur assez de pages, ou pour un brief sans bilan", () => {
    expect(fragileMessage(undefined)).toBeNull();
    expect(fragileMessage({ pages: [read(1), read(2), read(3)], fragile: false, prudentWordCount: false })).toBeNull();
    expect(BRIEF_MIN_RELIABLE_PAGES).toBe(3);
  });

  it("une seule page : avertissement « Brief fragile » avec le détail et la fourchette prudente", () => {
    const message = fragileMessage({ pages: [read(1), failed(2, "refused")], fragile: true, prudentWordCount: true })!;
    expect(message).toMatch(/^Brief fragile : une seule page retenue \(1 page lue sur 2 : 1 refusée par le site\)\./);
    expect(message).toContain("fourchette prudente");
    expect(message).not.toContain("suit le plan");
  });

  it("longueur calée sur le plan : la phrase le dit ; un ancien bilan sans le champ reste inchangé", () => {
    const base = { pages: [read(1), failed(2, "refused")], fragile: true, prudentWordCount: true };
    const aligned = fragileMessage({ ...base, wordCountFromOutline: true })!;
    expect(aligned).toContain("pas une mesure du top 10 : la cible suit le plan proposé (environ 90 mots par intertitre).");
    expect(fragileMessage(base)).toMatch(/ La longueur est une fourchette prudente, pas une mesure du top 10\.$/);
    expect(fragileMessage({ ...base, wordCountFromOutline: false })).toBe(fragileMessage(base));
  });
});

describe("pageStatusLabel", () => {
  it("libellés", () => {
    expect(pageStatusLabel(read(1))).toBe("Lue");
    expect(pageStatusLabel(failed(1, "timeout"))).toBe("Hors délai");
    expect(pageStatusLabel({ status: "off_topic" })).toBe("Hors sujet");
    expect(pageStatusLabel({ status: "failed" })).toBe("Illisible");
  });
});
