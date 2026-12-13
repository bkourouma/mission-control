import { describe, expect, it } from "vitest";
import {
  compteurSaisie,
  dateComplete,
  dateRelative,
  formatCoutChat,
  formatMontantUsd,
  heureCourte,
  libelleSite,
  titreAffiche,
} from "./chat-formats";

const NBSP = " ";

/** Date locale (mois de 1 à 12) : les tests ne dépendent pas du fuseau du poste. */
const local = (y: number, mois: number, j: number, h = 0, mi = 0): Date => new Date(y, mois - 1, j, h, mi);
const iso = (d: Date): string => d.toISOString();

/** Maintenant de référence : 12 décembre 2026, 12 h 00 (heure locale). */
const NOW = local(2026, 12, 12, 12, 0);

/** Espaces de séparation des milliers (espace fine insécable selon Intl) : on les retire pour comparer les chiffres. */
const sansEspaces = (s: string): string => s.replace(/\s/g, "");

describe("formatMontantUsd", () => {
  it("affiche un entier sans décimales", () => {
    expect(formatMontantUsd(10)).toBe(`10${NBSP}$`);
    expect(formatMontantUsd(0)).toBe(`0${NBSP}$`);
  });

  it("affiche deux décimales avec virgule pour un montant non entier", () => {
    expect(formatMontantUsd(7.5)).toBe(`7,50${NBSP}$`);
    expect(formatMontantUsd(7.499)).toBe(`7,50${NBSP}$`);
    expect(formatMontantUsd(0.01)).toBe(`0,01${NBSP}$`);
  });

  it("groupe les milliers (borne 1000)", () => {
    const texte = formatMontantUsd(1000);
    expect(texte.endsWith(`${NBSP}$`)).toBe(true);
    expect(/^1\s000 \$$/.test(texte)).toBe(true);
    expect(sansEspaces(texte)).toBe("1000$");
  });

  it("affiche un tiret cadratin pour une valeur non finie", () => {
    expect(formatMontantUsd(Number.NaN)).toBe("—");
    expect(formatMontantUsd(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatMontantUsd(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatCoutChat", () => {
  it("affiche un tiret pour null, undefined, NaN ou infini", () => {
    expect(formatCoutChat(null)).toBe("—");
    expect(formatCoutChat(undefined)).toBe("—");
    expect(formatCoutChat(Number.NaN)).toBe("—");
    expect(formatCoutChat(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("affiche 0 $ pour un coût nul", () => {
    expect(formatCoutChat(0)).toBe(`0${NBSP}$`);
  });

  it("affiche « moins de 0,01 $ » strictement en dessous de 0,01", () => {
    expect(formatCoutChat(0.0099)).toBe(`moins de 0,01${NBSP}$`);
    expect(formatCoutChat(0.005)).toBe(`moins de 0,01${NBSP}$`);
  });

  it("affiche 0,01 $ à la borne 0,01 incluse", () => {
    expect(formatCoutChat(0.01)).toBe(`0,01${NBSP}$`);
  });

  it("affiche deux décimales au-delà du seuil", () => {
    expect(formatCoutChat(0.42)).toBe(`0,42${NBSP}$`);
    expect(formatCoutChat(12.3)).toBe(`12,30${NBSP}$`);
  });

  it("groupe les milliers (borne 1000)", () => {
    const texte = formatCoutChat(1000);
    expect(texte.endsWith(`${NBSP}$`)).toBe(true);
    expect(sansEspaces(texte)).toBe("1000,00$");
  });
});

describe("dateRelative", () => {
  it("affiche « à l'instant » pour moins d'une minute", () => {
    expect(dateRelative(iso(new Date(NOW.getTime() - 30_000)), NOW)).toBe("à l'instant");
    expect(dateRelative(iso(NOW), NOW)).toBe("à l'instant");
  });

  it("affiche les minutes puis les heures avant 24 h", () => {
    expect(dateRelative(iso(new Date(NOW.getTime() - 60_000)), NOW)).toBe(`il y a 1${NBSP}min`);
    expect(dateRelative(iso(new Date(NOW.getTime() - 5 * 60_000)), NOW)).toBe(`il y a 5${NBSP}min`);
    expect(dateRelative(iso(new Date(NOW.getTime() - (3_600_000 - 1_000))), NOW)).toBe(`il y a 59${NBSP}min`);
    expect(dateRelative(iso(local(2026, 12, 12, 10, 0)), NOW)).toBe(`il y a 2${NBSP}h`);
  });

  it("affiche les heures même si la date est la veille, tant que l'écart est inférieur à 24 h", () => {
    expect(dateRelative(iso(local(2026, 12, 11, 23, 30)), NOW)).toBe(`il y a 12${NBSP}h`);
  });

  it("affiche « hier » pour la veille au-delà de 24 h", () => {
    expect(dateRelative(iso(local(2026, 12, 11, 10, 0)), NOW)).toBe("hier");
  });

  it("affiche les jours jusqu'à une semaine", () => {
    expect(dateRelative(iso(local(2026, 12, 9, 12, 0)), NOW)).toBe(`il y a 3${NBSP}j`);
    expect(dateRelative(iso(local(2026, 12, 6, 12, 0)), NOW)).toBe(`il y a 6${NBSP}j`);
  });

  it("affiche une date courte au-delà d'une semaine", () => {
    expect(dateRelative(iso(local(2026, 12, 5, 12, 0)), NOW)).toBe(`5${NBSP}déc.`);
    expect(dateRelative(iso(local(2026, 11, 20, 9, 0)), NOW)).toBe(`20${NBSP}nov.`);
  });

  it("ajoute l'année quand elle n'est pas celle de maintenant", () => {
    expect(dateRelative(iso(local(2025, 12, 12, 9, 0)), NOW)).toBe(`12${NBSP}déc. 2025`);
  });

  it("affiche une date courte pour une date future de plus d'une minute", () => {
    expect(dateRelative(iso(local(2026, 12, 14, 12, 0)), NOW)).toBe(`14${NBSP}déc.`);
    expect(dateRelative(iso(new Date(NOW.getTime() + 30_000)), NOW)).toBe("à l'instant");
  });

  it("renvoie une chaîne vide pour une date absente ou invalide", () => {
    expect(dateRelative(null, NOW)).toBe("");
    expect(dateRelative(undefined, NOW)).toBe("");
    expect(dateRelative("", NOW)).toBe("");
    expect(dateRelative("pas une date", NOW)).toBe("");
  });
});

describe("dateComplete", () => {
  it("affiche la date et l'heure complètes", () => {
    expect(dateComplete(iso(local(2026, 12, 12, 14, 5)))).toBe(`12 décembre 2026 à 14${NBSP}h${NBSP}05`);
  });

  it("renvoie une chaîne vide pour une date absente ou invalide", () => {
    expect(dateComplete(null)).toBe("");
    expect(dateComplete("n'importe quoi")).toBe("");
  });
});

describe("heureCourte", () => {
  it("affiche l'heure sur deux chiffres", () => {
    expect(heureCourte(iso(local(2026, 12, 12, 14, 5)))).toBe("14:05");
    expect(heureCourte(iso(local(2026, 12, 12, 0, 0)))).toBe("00:00");
  });

  it("renvoie une chaîne vide pour une date absente ou invalide", () => {
    expect(heureCourte(undefined)).toBe("");
    expect(heureCourte("pas une date")).toBe("");
  });
});

describe("titreAffiche", () => {
  it("affiche « Nouvelle discussion » si le titre est vide", () => {
    expect(titreAffiche(null)).toBe("Nouvelle discussion");
    expect(titreAffiche(undefined)).toBe("Nouvelle discussion");
    expect(titreAffiche("")).toBe("Nouvelle discussion");
    expect(titreAffiche("   ")).toBe("Nouvelle discussion");
  });

  it("réduit les espaces multiples et retire les espaces de bord", () => {
    expect(titreAffiche("  Audit   du\tsite  ")).toBe("Audit du site");
  });

  it("garde un titre déjà propre", () => {
    expect(titreAffiche("Positions de la semaine")).toBe("Positions de la semaine");
  });
});

describe("compteurSaisie", () => {
  const MAX = 8_000;

  it("n'affiche rien en dessous de 80 %", () => {
    expect(compteurSaisie(0, MAX)).toEqual({ afficher: false, restant: 8_000, depasse: false, ton: "normal" });
    expect(compteurSaisie(6_399, MAX)).toEqual({ afficher: false, restant: 1_601, depasse: false, ton: "normal" });
  });

  it("affiche à partir de 80 % (borne incluse), ton normal", () => {
    expect(compteurSaisie(6_400, MAX)).toEqual({ afficher: true, restant: 1_600, depasse: false, ton: "normal" });
    expect(compteurSaisie(7_199, MAX)).toEqual({ afficher: true, restant: 801, depasse: false, ton: "normal" });
  });

  it("passe en ton « attention » à partir de 90 % (borne incluse)", () => {
    expect(compteurSaisie(7_200, MAX)).toEqual({ afficher: true, restant: 800, depasse: false, ton: "attention" });
    expect(compteurSaisie(8_000, MAX)).toEqual({ afficher: true, restant: 0, depasse: false, ton: "attention" });
  });

  it("passe en ton « erreur » au-delà du maximum, restant négatif", () => {
    expect(compteurSaisie(8_001, MAX)).toEqual({ afficher: true, restant: -1, depasse: true, ton: "erreur" });
  });

  it("respecte les seuils sur un petit maximum", () => {
    expect(compteurSaisie(7, 10)).toMatchObject({ afficher: false, ton: "normal" });
    expect(compteurSaisie(8, 10)).toMatchObject({ afficher: true, ton: "normal" });
    expect(compteurSaisie(9, 10)).toMatchObject({ afficher: true, ton: "attention" });
    expect(compteurSaisie(11, 10)).toMatchObject({ afficher: true, ton: "erreur", depasse: true, restant: -1 });
  });
});

describe("libelleSite", () => {
  const sites = [
    { id: "alliance", name: "Alliance Consultants" },
    { id: "immo", name: "  ImmoTopia  " },
    { id: "vide", name: "  " },
  ];

  it("affiche « Tous les sites » sans site choisi", () => {
    expect(libelleSite(null, sites)).toBe("Tous les sites");
    expect(libelleSite(undefined, sites)).toBe("Tous les sites");
    expect(libelleSite("", sites)).toBe("Tous les sites");
    expect(libelleSite("   ", sites)).toBe("Tous les sites");
  });

  it("affiche le nom du site quand il est trouvé", () => {
    expect(libelleSite("alliance", sites)).toBe("Alliance Consultants");
    expect(libelleSite("immo", sites)).toBe("ImmoTopia");
  });

  it("affiche l'identifiant quand le site est absent de la liste ou sans nom", () => {
    expect(libelleSite("inconnu", sites)).toBe("inconnu");
    expect(libelleSite("vide", sites)).toBe("vide");
    expect(libelleSite("alliance", undefined)).toBe("alliance");
    expect(libelleSite("alliance", [])).toBe("alliance");
  });
});
