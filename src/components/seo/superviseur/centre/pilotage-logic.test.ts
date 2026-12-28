import { describe, expect, it } from "vitest";
import type {
  CentreActionDto,
  CentreActionEtat,
  CentreActionId,
  CentreDevis,
  CentreLancementResultat,
  CentreStatut,
} from "@/lib/seo/superviseur/centre/types";
import { ApiError } from "@/lib/api-client";
import { actionsSerialisables } from "@/lib/seo/superviseur/centre/registre";
import { MESSAGE_CLE_PAGESPEED_ABSENTE } from "@/lib/seo/superviseur/centre/lanceurs/vitesse";
import {
  detailCellule,
  basculerFiltreCompteur,
  filtreCompteurActif,
  groupesAffiches,
  TEXTE_NON_LIVRE,
  agregerDevis,
  depenseMaximale,
  aTravailEnCours,
  bilanLancement,
  categorieResultat,
  compterCellules,
  construireLignes,
  cleEtat,
  estEnTravail,
  estPayante,
  etatCellule,
  filtrerSites,
  filtresActifs,
  formatUsd,
  indexerEtats,
  libelleLancer,
  libelleResultat,
  libelleStatut,
  lignesDepuisEtats,
  lirePlafond,
  peutLancer,
  planifierLancement,
  plafondSuggere,
  regrouperParRubrique,
  resumeLancement,
  dateRelative,
  texteInfoCellule,
  noteDevisAction,
  texteErreurCentre,
  validerPlafond,
  actionsOrdonnees,
  type EtatIndex,
  type SiteLigne,
  type TotalDevis,
} from "./pilotage-logic";

// ── Fixtures ─────────────────────────────────────────────────

const DTO_REGISTRE = actionsSerialisables();

/** Définition réelle du registre, par identifiant. */
const dto = (id: CentreActionId): CentreActionDto => {
  const trouvee = DTO_REGISTRE.find((a) => a.id === id);
  if (!trouvee) throw new Error(`action absente du registre : ${id}`);
  return trouvee;
};

const etat = (siteId: string, actionId: CentreActionId, statut: CentreStatut, extra: Partial<CentreActionEtat> = {}): CentreActionEtat => ({
  siteId,
  actionId,
  statut,
  ...extra,
});

const index = (...etats: CentreActionEtat[]): EtatIndex => indexerEtats(etats);

const site = (id: string, extra: Partial<SiteLigne> = {}): SiteLigne => ({ id, name: `Site ${id}`, domain: `${id}.test`, dossier: null, ...extra });

const devis = (siteId: string, extra: Partial<CentreDevis> = {}): CentreDevis => ({
  siteId,
  actionId: "POSITIONS_RELEVE",
  requis: true,
  coutUsd: 0,
  disponible: true,
  ...extra,
});

const lancementOk = (siteId: string, statut: CentreStatut = "EN_FILE"): CentreLancementResultat => ({
  siteId,
  actionId: "AUDIT_TECHNIQUE",
  ok: true,
  statut,
});

const lancementRefuse = (siteId: string, code: CentreLancementResultat["code"], extra: Partial<CentreLancementResultat> = {}): CentreLancementResultat => ({
  siteId,
  actionId: "AUDIT_TECHNIQUE",
  ok: false,
  statut: "JAMAIS",
  code,
  ...extra,
});

/** Espaces insécables fines (U+202F) de `toLocaleString` ramenées à des espaces simples. */
const norm = (s: string): string => s.replace(/\s/g, " ");

const MAINTENANT = new Date("2026-11-30T12:00:00Z");

// ── regrouperParRubrique ─────────────────────────────────────

describe("regrouperParRubrique", () => {
  it("range le registre complet dans l'ordre d'affichage, sans « Autres »", () => {
    const groupes = regrouperParRubrique(DTO_REGISTRE);
    expect(groupes.map((g) => g.libelle)).toEqual([
      "Audit",
      "Search Console",
      "Positions",
      "Visibilité IA",
      "Backlinks",
      "Contenu",
      "Rapports",
      "Agent",
      "Superviseur",
    ]);
    expect(groupes.some((g) => g.id === "autres")).toBe(false);
  });

  it("place chaque action du registre dans une rubrique (aucune ne tombe dans « Autres »)", () => {
    const ranges = actionsOrdonnees(regrouperParRubrique(DTO_REGISTRE)).map((a) => a.id);
    expect([...ranges].sort()).toEqual(DTO_REGISTRE.map((a) => a.id).sort());
  });

  it("l'ordre des rubriques ne dépend pas de l'ordre reçu", () => {
    const inverse = [...DTO_REGISTRE].reverse();
    expect(regrouperParRubrique(inverse).map((g) => g.id)).toEqual(regrouperParRubrique(DTO_REGISTRE).map((g) => g.id));
  });

  it("l'ordre des actions dans une rubrique suit la définition (Contenu : idées puis originalité)", () => {
    const groupes = regrouperParRubrique([dto("ORIGINALITE_PAGES"), dto("IDEES_ACTUALISER")]);
    expect(groupes).toHaveLength(1);
    expect(groupes[0].id).toBe("contenu");
    expect(groupes[0].actions.map((a) => a.id)).toEqual(["IDEES_ACTUALISER", "ORIGINALITE_PAGES"]);
  });

  it("l'audit regroupe l'audit technique et la vitesse PageSpeed", () => {
    const groupes = regrouperParRubrique([dto("VITESSE_PAGESPEED"), dto("AUDIT_TECHNIQUE")]);
    expect(groupes.map((g) => g.libelle)).toEqual(["Audit"]);
    expect(groupes[0].actions.map((a) => a.id)).toEqual(["AUDIT_TECHNIQUE", "VITESSE_PAGESPEED"]);
  });

  it("omet les rubriques vides", () => {
    const groupes = regrouperParRubrique([dto("AGENT_SEO"), dto("AUDIT_TECHNIQUE")]);
    expect(groupes.map((g) => g.libelle)).toEqual(["Audit", "Agent"]);
  });

  it("une action inconnue va dans « Autres », en dernier", () => {
    const inconnue = { ...dto("AUDIT_TECHNIQUE"), id: "NOUVELLE_ACTION" as CentreActionId };
    const groupes = regrouperParRubrique([inconnue, dto("PASSAGE_SUPERVISEUR")]);
    expect(groupes.map((g) => g.libelle)).toEqual(["Superviseur", "Autres"]);
    const autres = groupes[groupes.length - 1];
    expect(autres.id).toBe("autres");
    expect(autres.libelle).toBe("Autres");
    expect(autres.actions.map((a) => a.id)).toEqual(["NOUVELLE_ACTION"]);
  });

  it("liste vide : aucun groupe", () => {
    expect(regrouperParRubrique([])).toEqual([]);
  });
});

describe("actionsOrdonnees", () => {
  it("aplatit les groupes dans l'ordre d'affichage", () => {
    const groupes = regrouperParRubrique([dto("AGENT_SEO"), dto("AUDIT_TECHNIQUE"), dto("ORIGINALITE_PAGES")]);
    expect(actionsOrdonnees(groupes).map((a) => a.id)).toEqual(["AUDIT_TECHNIQUE", "ORIGINALITE_PAGES", "AGENT_SEO"]);
  });
});

// ── Index des états ──────────────────────────────────────────

describe("indexerEtats et etatCellule", () => {
  it("la clé est « siteId|actionId »", () => {
    expect(cleEtat("s1", "AUDIT_TECHNIQUE")).toBe("s1|AUDIT_TECHNIQUE");
  });

  it("retrouve l'état d'une cellule", () => {
    const e = etat("s1", "AUDIT_TECHNIQUE", "OK", { derniereExecution: "2026-11-30T10:00:00Z" });
    const idx = index(e);
    expect(etatCellule(idx, "s1", "AUDIT_TECHNIQUE")).toBe(e);
  });

  it("cellule absente = JAMAIS (défaut), jamais autre chose", () => {
    expect(etatCellule(index(), "s1", "AUDIT_TECHNIQUE")).toEqual({ siteId: "s1", actionId: "AUDIT_TECHNIQUE", statut: "JAMAIS" });
  });

  it("un état d'un autre site ou d'une autre action ne sert pas de défaut", () => {
    const idx = index(etat("s1", "AUDIT_TECHNIQUE", "ECHEC"));
    expect(etatCellule(idx, "s2", "AUDIT_TECHNIQUE").statut).toBe("JAMAIS");
    expect(etatCellule(idx, "s1", "AGENT_SEO").statut).toBe("JAMAIS");
  });

  it("un index vide donne JAMAIS partout", () => {
    expect(etatCellule(new Map(), "x", "AGENT_SEO").statut).toBe("JAMAIS");
  });
});

// ── Libellés et statuts ──────────────────────────────────────

describe("libellés de statut", () => {
  it("libellé français de chaque statut", () => {
    expect(libelleStatut("JAMAIS")).toBe("Jamais lancée");
    expect(libelleStatut("EN_FILE")).toBe("En file");
    expect(libelleStatut("EN_COURS")).toBe("En cours");
    expect(libelleStatut("OK")).toBe("À jour");
    expect(libelleStatut("ECHEC")).toBe("Échec");
    expect(libelleStatut("INDISPONIBLE")).toBe("Indisponible");
  });

  it("estEnTravail : seulement EN_FILE et EN_COURS", () => {
    expect(estEnTravail("EN_FILE")).toBe(true);
    expect(estEnTravail("EN_COURS")).toBe(true);
    for (const s of ["JAMAIS", "OK", "ECHEC", "INDISPONIBLE"] as const) expect(estEnTravail(s)).toBe(false);
  });
});

describe("libelleLancer, peutLancer", () => {
  it("« Relancer » seulement après un échec", () => {
    expect(libelleLancer("ECHEC")).toBe("Relancer");
    for (const s of ["JAMAIS", "OK", "EN_FILE", "EN_COURS", "INDISPONIBLE"] as const) expect(libelleLancer(s)).toBe("Lancer");
  });

  it("« Lancer » (pas « Relancer ») après un échec à ne pas relancer", () => {
    expect(libelleLancer("ECHEC", "Facturé mais illisible. Inutile de relancer le relevé.")).toBe("Lancer");
    expect(libelleLancer("ECHEC", "Erreur réseau.")).toBe("Relancer");
  });

  it("peutLancer : non si indisponible ni en travail", () => {
    expect(peutLancer("JAMAIS")).toBe(true);
    expect(peutLancer("OK")).toBe(true);
    expect(peutLancer("ECHEC")).toBe(true);
    expect(peutLancer("EN_FILE")).toBe(false);
    expect(peutLancer("EN_COURS")).toBe(false);
    expect(peutLancer("INDISPONIBLE")).toBe(false);
  });
});

// ── Dates et info-bulle ──────────────────────────────────────

describe("dateRelative", () => {
  it("« Jamais » sans dernière exécution", () => {
    expect(dateRelative({}, MAINTENANT)).toBe("Jamais");
  });

  it("date relative par rapport au `now` fixé", () => {
    expect(dateRelative({ derniereExecution: "2026-11-30T09:00:00Z" }, MAINTENANT)).toBe("il y a 3 h");
    expect(dateRelative({ derniereExecution: "2026-11-30T11:59:30Z" }, MAINTENANT)).toBe("à l'instant");
    expect(dateRelative({ derniereExecution: "2026-11-29T11:00:00Z" }, MAINTENANT)).toBe("il y a 1 jour");
    expect(dateRelative({ derniereExecution: "2026-11-28T11:00:00Z" }, MAINTENANT)).toBe("il y a 2 jours");
  });
});

describe("texteInfoCellule", () => {
  it("cellule jamais lancée : seulement le statut", () => {
    expect(texteInfoCellule(etat("s1", "AUDIT_TECHNIQUE", "JAMAIS"), MAINTENANT)).toBe("Jamais lancée");
  });

  it("statut, date relative puis message", () => {
    const e = etat("s1", "AUDIT_TECHNIQUE", "OK", { derniereExecution: "2026-11-30T10:00:00Z", message: "12 pages analysées" });
    expect(texteInfoCellule(e, MAINTENANT)).toBe("À jour · il y a 2 h · 12 pages analysées");
  });

  it("échec avec message", () => {
    const e = etat("s1", "POSITIONS_RELEVE", "ECHEC", { derniereExecution: "2026-11-30T11:55:00Z", message: "quota dépassé" });
    expect(texteInfoCellule(e, MAINTENANT)).toBe("Échec · il y a 5 min · quota dépassé");
  });

  it("indisponible : la raison prime sur le message", () => {
    const e = etat("s1", "AGENT_SEO", "INDISPONIBLE", { raisonIndisponible: "aucun site Umami lié", message: "autre texte" });
    expect(texteInfoCellule(e, MAINTENANT)).toBe("Indisponible · aucun site Umami lié");
  });

  it("indisponible sans raison : repli sur le message", () => {
    const e = etat("s1", "AGENT_SEO", "INDISPONIBLE", { message: "pas de site" });
    expect(texteInfoCellule(e, MAINTENANT)).toBe("Indisponible · pas de site");
  });

  it("en file sans date ni message : le libellé seul", () => {
    expect(texteInfoCellule(etat("s1", "AUDIT_TECHNIQUE", "EN_FILE"), MAINTENANT)).toBe("En file");
  });
});

// ── Payant et devis ──────────────────────────────────────────

describe("estPayante", () => {
  it("gratuite sans devis : non payante", () => {
    expect(estPayante({ cout: "GRATUIT", devisRequis: false })).toBe(false);
  });

  it("coût non gratuit : payante, même sans devis", () => {
    expect(estPayante({ cout: "CLAUDE", devisRequis: false })).toBe(true);
  });

  it("devis requis : payante", () => {
    expect(estPayante({ cout: "GRATUIT", devisRequis: true })).toBe(true);
  });

  it("sur le registre : positions et visibilité IA payantes, audit gratuit", () => {
    expect(estPayante(dto("POSITIONS_RELEVE"))).toBe(true);
    expect(estPayante(dto("VISIBILITE_IA"))).toBe(true);
    expect(estPayante(dto("AUDIT_TECHNIQUE"))).toBe(false);
  });

});

describe("agregerDevis", () => {
  it("liste vide : tout à zéro", () => {
    expect(agregerDevis([])).toEqual({ totalUsd: 0, maxParSiteUsd: 0, estimes: 0, nonEstimes: 0, indisponibles: 0, plafondRequis: false, siteIdsLancables: [] });
  });

  it("additionne les coûts des sites disponibles et exclut les indisponibles", () => {
    const total = agregerDevis([
      devis("s1", { coutUsd: 1.5 }),
      devis("s2", { coutUsd: 2.25 }),
      devis("s3", { coutUsd: 10, disponible: false, raison: "aucun site lié" }),
    ]);
    expect(total.totalUsd).toBe(3.75);
    expect(total.maxParSiteUsd).toBe(2.25);
    expect(total.estimes).toBe(2);
    expect(total.indisponibles).toBe(1);
    expect(total.siteIdsLancables).toEqual(["s1", "s2"]);
  });

  it("un coût null ou non fini compte comme non estimé, le site reste lançable", () => {
    const total = agregerDevis([devis("s1", { coutUsd: null }), devis("s2", { coutUsd: Number.NaN }), devis("s3", { coutUsd: 0.5 })]);
    expect(total.nonEstimes).toBe(2);
    expect(total.estimes).toBe(1);
    expect(total.totalUsd).toBe(0.5);
    expect(total.siteIdsLancables).toEqual(["s1", "s2", "s3"]);
  });

  it("plafond requis si un site disponible l'exige", () => {
    expect(agregerDevis([devis("s1", { requis: false, coutUsd: 0 }), devis("s2", { requis: true, coutUsd: 0 })]).plafondRequis).toBe(true);
  });

  it("un devis requis sur un site indisponible n'impose pas de plafond", () => {
    expect(agregerDevis([devis("s1", { requis: false, coutUsd: 0 }), devis("s2", { requis: true, coutUsd: 3, disponible: false })]).plafondRequis).toBe(false);
  });

  it("arrondit les sommes flottantes (0,1 + 0,2 = 0,3)", () => {
    expect(agregerDevis([devis("s1", { coutUsd: 0.1 }), devis("s2", { coutUsd: 0.2 })]).totalUsd).toBe(0.3);
  });
});

describe("depenseMaximale", () => {
  it("plafond par site × nombre de sites, sans dérive flottante", () => {
    expect(depenseMaximale(0.1, 3)).toBe(0.3);
    expect(depenseMaximale(2, 5)).toBe(10);
    expect(depenseMaximale(2, 0)).toBe(0);
  });
});

describe("plafondSuggere", () => {
  it("arrondit au cent supérieur : 0,034 → 0,04", () => {
    expect(plafondSuggere(0.034)).toBe(0.04);
  });

  it("un montant déjà au cent reste inchangé : 0,05 → 0,05", () => {
    expect(plafondSuggere(0.05)).toBe(0.05);
  });

  it("zéro reste zéro", () => {
    expect(plafondSuggere(0)).toBe(0);
  });

  it("1,2 → 1,2", () => {
    expect(plafondSuggere(1.2)).toBe(1.2);
  });

  it("cas flottant 0,1 + 0,2 → 0,3 (pas 0,31)", () => {
    expect(plafondSuggere(0.1 + 0.2)).toBe(0.3);
  });

  it("un montant positif minuscule donne au moins 0,01", () => {
    expect(plafondSuggere(0.0001)).toBe(0.01);
  });

  it("négatif ou NaN : 0", () => {
    expect(plafondSuggere(-3)).toBe(0);
    expect(plafondSuggere(Number.NaN)).toBe(0);
  });

  it("12,001 → 12,01", () => {
    expect(plafondSuggere(12.001)).toBe(12.01);
  });
});

describe("formatUsd", () => {
  it("valeur absente ou non finie : « non estimé »", () => {
    expect(formatUsd(null)).toBe("non estimé");
    expect(formatUsd(undefined)).toBe("non estimé");
    expect(formatUsd(Number.NaN)).toBe("non estimé");
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe("non estimé");
  });

  it("montant positif minuscule : « < 0,01 $ »", () => {
    expect(formatUsd(0.004)).toBe("< 0,01 $");
  });

  it("zéro : deux décimales, pas de seuil", () => {
    expect(formatUsd(0)).toBe("0,00 $");
  });

  it("virgule décimale et deux décimales", () => {
    expect(formatUsd(0.05)).toBe("0,05 $");
    expect(formatUsd(1.2)).toBe("1,20 $");
  });

  it("séparateur de milliers français", () => {
    expect(norm(formatUsd(1234.5))).toBe("1 234,50 $");
  });
});

describe("lirePlafond", () => {
  it("accepte la virgule et le point", () => {
    expect(lirePlafond("1,5")).toBe(1.5);
    expect(lirePlafond("2.25")).toBe(2.25);
  });

  it("ignore les espaces, y compris dans les milliers", () => {
    expect(lirePlafond("  3 000 ")).toBe(3000);
  });

  it("zéro est un plafond valide", () => {
    expect(lirePlafond("0")).toBe(0);
  });

  it("vide, invalide, négatif ou infini : null", () => {
    expect(lirePlafond("")).toBeNull();
    expect(lirePlafond("   ")).toBeNull();
    expect(lirePlafond("abc")).toBeNull();
    expect(lirePlafond("-1")).toBeNull();
    expect(lirePlafond("Infinity")).toBeNull();
  });
});

describe("validerPlafond", () => {
  const total = (...devisList: CentreDevis[]): TotalDevis => agregerDevis(devisList);

  it("saisie non numérique : refus", () => {
    const t = total(devis("s1", { coutUsd: 1 }));
    expect(validerPlafond(t, "abc")).toEqual({ ok: false, raison: "Saisissez un montant valide en dollars." });
  });

  it("aucun site lançable : refus, même sans saisie", () => {
    const t = total(devis("s1", { coutUsd: 1, disponible: false }));
    expect(validerPlafond(t, "")).toEqual({ ok: false, raison: "Aucun site ne peut être lancé." });
  });

  it("plafond requis et saisie vide : refus", () => {
    const t = total(devis("s1", { requis: true, coutUsd: 1 }));
    expect(validerPlafond(t, "")).toEqual({ ok: false, raison: "Indiquez le plafond que vous acceptez de dépenser par site." });
  });

  it("plafond non requis et saisie vide : accepté sans plafond", () => {
    const t = total(devis("s1", { requis: false, coutUsd: 0 }));
    expect(validerPlafond(t, "")).toEqual({ ok: true, maxCostUsd: undefined });
  });

  it("plafond par site inférieur au devis : refus avec le montant du devis", () => {
    const t = total(devis("s1", { coutUsd: 1.2 }));
    expect(validerPlafond(t, "1")).toEqual({ ok: false, raison: "Le plafond par site est inférieur au plus gros devis (1,20 $)." });
  });

  it("plafond égal au devis : accepté", () => {
    const t = total(devis("s1", { coutUsd: 1.2 }));
    expect(validerPlafond(t, "1,20")).toEqual({ ok: true, maxCostUsd: 1.2 });
  });

  it("plafond supérieur au devis : accepté", () => {
    const t = total(devis("s1", { coutUsd: 1 }), devis("s2", { coutUsd: 2 }));
    expect(validerPlafond(t, "5")).toEqual({ ok: true, maxCostUsd: 5 });
  });

  it("le plafond est par site : il se compare au plus gros devis, pas au total", () => {
    const t = total(devis("s1", { coutUsd: 1 }), devis("s2", { coutUsd: 2 }), devis("s3", { coutUsd: 1.5 }));
    expect(validerPlafond(t, "2")).toEqual({ ok: true, maxCostUsd: 2 });
    expect(validerPlafond(t, "1,99").ok).toBe(false);
  });

  it("sans estimation chiffrée, aucune comparaison avec le devis", () => {
    const t = total(devis("s1", { coutUsd: null }));
    expect(validerPlafond(t, "0,01")).toEqual({ ok: true, maxCostUsd: 0.01 });
  });
});

// ── Résultats de lancement ───────────────────────────────────

describe("categorieResultat", () => {
  it("ok → « ok »", () => {
    expect(categorieResultat({ ok: true, code: undefined })).toBe("ok");
  });

  it("refus → son code", () => {
    expect(categorieResultat({ ok: false, code: "PLAFOND" })).toBe("PLAFOND");
  });

  it("refus sans code → ERREUR", () => {
    expect(categorieResultat({ ok: false, code: undefined })).toBe("ERREUR");
  });
});

describe("libelleResultat", () => {
  it("lancé sans message : « Lancé »", () => {
    expect(libelleResultat(lancementOk("s1", "EN_FILE"))).toBe("Lancé");
  });

  it("terminé immédiatement : « Terminé »", () => {
    expect(libelleResultat(lancementOk("s1", "OK"))).toBe("Terminé");
  });

  it("lancé avec message : le message suit le libellé", () => {
    expect(libelleResultat({ ...lancementOk("s1"), message: "3 pages" })).toBe("Lancé : 3 pages");
  });

  it("devis requis : libellé et devis chiffré", () => {
    expect(libelleResultat(lancementRefuse("s1", "DEVIS_REQUIS", { devis: { coutUsd: 0.5 } }))).toBe(
      "Devis requis avant de lancer (devis 0,50 $)",
    );
  });

  it("devis non estimable : pas de parenthèse de devis", () => {
    expect(libelleResultat(lancementRefuse("s1", "DEVIS_REQUIS", { devis: { coutUsd: null } }))).toBe("Devis requis avant de lancer");
  });

  it("plafond dépassé avec le message du serveur", () => {
    expect(libelleResultat(lancementRefuse("s1", "PLAFOND", { devis: { coutUsd: 2 }, message: "essayez 3 $" }))).toBe(
      "Plafond dépassé : le devis est supérieur au plafond fixé (devis 2,00 $) — essayez 3 $",
    );
  });

  it("déjà en cours, indisponible, erreur", () => {
    expect(libelleResultat(lancementRefuse("s1", "DEJA_EN_COURS"))).toBe("Déjà en cours : rien n'a été relancé");
    expect(libelleResultat(lancementRefuse("s1", "INDISPONIBLE"))).toBe("Indisponible pour ce site");
    expect(libelleResultat(lancementRefuse("s1", "ERREUR"))).toBe("Erreur : l'action n'a pas démarré");
  });
});

describe("bilanLancement", () => {
  it("compte les lancés, les refusés et par code", () => {
    const b = bilanLancement([
      lancementOk("s1"),
      lancementRefuse("s2", "DEVIS_REQUIS"),
      lancementRefuse("s3", "DEVIS_REQUIS"),
      lancementRefuse("s4", "PLAFOND"),
    ]);
    expect(b).toEqual({ total: 4, lances: 1, refuses: 3, parCode: { DEVIS_REQUIS: 2, PLAFOND: 1 } });
  });

  it("un refus sans code compte comme ERREUR", () => {
    expect(bilanLancement([{ ...lancementRefuse("s1", undefined) }]).parCode).toEqual({ ERREUR: 1 });
  });

  it("liste vide", () => {
    expect(bilanLancement([])).toEqual({ total: 0, lances: 0, refuses: 0, parCode: {} });
  });
});

describe("resumeLancement", () => {
  const LIBELLE = "Audit technique";

  it("rien à lancer", () => {
    expect(resumeLancement([], LIBELLE)).toBe("Aucun site à lancer.");
  });

  it("un seul site lancé", () => {
    expect(resumeLancement([lancementOk("s1")], LIBELLE)).toBe("« Audit technique » lancée.");
  });

  it("plusieurs sites lancés, sans refus", () => {
    expect(resumeLancement([lancementOk("s1"), lancementOk("s2"), lancementOk("s3")], LIBELLE)).toBe("« Audit technique » lancée sur 3 sites.");
  });

  it("lancements partiels : compte et détail des refus", () => {
    const r = [lancementOk("s1"), lancementOk("s2"), lancementOk("s3"), lancementRefuse("s4", "DEJA_EN_COURS")];
    expect(resumeLancement(r, LIBELLE)).toBe("« Audit technique » lancée sur 3 sites sur 4 (1 déjà en cours).");
  });

  it("un seul site lancé sur deux : singulier", () => {
    expect(resumeLancement([lancementOk("s1"), lancementRefuse("s2", "DEVIS_REQUIS")], LIBELLE)).toBe(
      "« Audit technique » lancée sur 1 site sur 2 (1 sans devis).",
    );
  });

  it("aucun lancement : détail de tous les refus", () => {
    const r = [lancementRefuse("s1", "DEVIS_REQUIS"), lancementRefuse("s2", "DEVIS_REQUIS"), lancementRefuse("s3", "PLAFOND")];
    expect(resumeLancement(r, LIBELLE)).toBe("« Audit technique » n'a démarré sur aucun site (2 sans devis, 1 au-dessus du plafond).");
  });

  it("aucun lancement avec un seul refus", () => {
    expect(resumeLancement([lancementRefuse("s1", "ERREUR")], LIBELLE)).toBe("« Audit technique » n'a démarré sur aucun site (1 en erreur).");
  });
});

// ── Compteurs et filtres ─────────────────────────────────────

describe("compterCellules", () => {
  const sites = [site("s1"), site("s2")];
  const actions = [dto("AUDIT_TECHNIQUE"), dto("POSITIONS_RELEVE"), dto("AGENT_SEO")];

  it("compte chaque cellule dans une seule catégorie, cellules absentes = jamais", () => {
    const idx = index(
      etat("s1", "AUDIT_TECHNIQUE", "EN_FILE"),
      etat("s1", "POSITIONS_RELEVE", "EN_COURS"),
      etat("s1", "AGENT_SEO", "ECHEC"),
      etat("s2", "AUDIT_TECHNIQUE", "OK"),
      etat("s2", "POSITIONS_RELEVE", "INDISPONIBLE"),
    );
    expect(compterCellules(sites, actions, idx)).toEqual({ enCours: 2, echecs: 1, jamais: 1, indisponibles: 1 });
  });

  it("la somme des compteurs vaut sites × actions", () => {
    const c = compterCellules(sites, actions, index(etat("s1", "AGENT_SEO", "OK")));
    expect(c.enCours + c.echecs + c.jamais + c.indisponibles).toBe(sites.length * actions.length - 1);
  });

  it("aucun site : tout à zéro", () => {
    expect(compterCellules([], actions, index())).toEqual({ enCours: 0, echecs: 0, jamais: 0, indisponibles: 0 });
  });
});

describe("aTravailEnCours", () => {
  it("vrai si une cellule est en file ou en cours", () => {
    expect(aTravailEnCours([etat("s1", "AUDIT_TECHNIQUE", "OK"), etat("s2", "AUDIT_TECHNIQUE", "EN_FILE")])).toBe(true);
    expect(aTravailEnCours([etat("s1", "AUDIT_TECHNIQUE", "EN_COURS")])).toBe(true);
  });

  it("faux sans travail en cours, y compris liste vide", () => {
    expect(aTravailEnCours([etat("s1", "AUDIT_TECHNIQUE", "OK"), etat("s1", "AGENT_SEO", "ECHEC")])).toBe(false);
    expect(aTravailEnCours([])).toBe(false);
  });
});

describe("filtrerSites et filtresActifs", () => {
  const sites: SiteLigne[] = [
    site("a", { name: "Alliance Consultants", domain: "allianceconsultants.net", dossier: "Clients" }),
    site("b", { name: "École Digitale", domain: "ecoledigitale.ci", dossier: null }),
    site("c", { name: "ImmoTopia", domain: "immotopia.cloud", dossier: "Immobilier" }),
  ];
  const actions = [dto("AUDIT_TECHNIQUE"), dto("POSITIONS_RELEVE")];
  const idx = index(etat("a", "AUDIT_TECHNIQUE", "ECHEC"), etat("b", "POSITIONS_RELEVE", "EN_COURS"));
  const ids = (liste: SiteLigne[]) => liste.map((s) => s.id);
  const filtre = (texte: string, problemesSeulement = false) => filtrerSites(sites, { texte, problemesSeulement }, actions, idx);

  it("sans filtre : tous les sites, dans l'ordre reçu", () => {
    expect(ids(filtre(""))).toEqual(["a", "b", "c"]);
  });

  it("texte sans accents : « ecole » trouve « École Digitale »", () => {
    expect(ids(filtre("ecole"))).toEqual(["b"]);
  });

  it("texte avec accents et majuscules : « ÉCOLE » trouve aussi", () => {
    expect(ids(filtre("ÉCOLE"))).toEqual(["b"]);
  });

  it("le texte est ignoré aux extrémités", () => {
    expect(ids(filtre("  immo  "))).toEqual(["c"]);
    expect(ids(filtre("   "))).toEqual(["a", "b", "c"]);
  });

  it("cherche aussi dans le domaine et le dossier", () => {
    expect(ids(filtre("net"))).toEqual(["a"]);
    expect(ids(filtre("clients"))).toEqual(["a"]);
  });

  it("un site sans dossier ne matche pas le mot « null »", () => {
    expect(ids(filtre("null"))).toEqual([]);
  });

  it("texte introuvable : liste vide", () => {
    expect(ids(filtre("introuvable"))).toEqual([]);
  });

  it("« problèmes seulement » ne garde que les sites avec au moins un échec", () => {
    expect(ids(filtre("", true))).toEqual(["a"]);
  });

  it("une cellule en cours n'est pas un problème", () => {
    expect(ids(filtrerSites([sites[1]], { texte: "", problemesSeulement: true }, actions, idx))).toEqual([]);
  });

  it("texte et problèmes se combinent", () => {
    expect(ids(filtre("alliance", true))).toEqual(["a"]);
    expect(ids(filtre("ecole", true))).toEqual([]);
  });

  it("filtresActifs : vrai si texte non vide ou problèmes seulement", () => {
    expect(filtresActifs({ texte: "", problemesSeulement: false })).toBe(false);
    expect(filtresActifs({ texte: "   ", problemesSeulement: false })).toBe(false);
    expect(filtresActifs({ texte: "a", problemesSeulement: false })).toBe(true);
    expect(filtresActifs({ texte: "", problemesSeulement: true })).toBe(true);
  });
});

// ── Lancements ───────────────────────────────────────────────

describe("planifierLancement", () => {
  const idx = index(
    etat("s2", "AUDIT_TECHNIQUE", "ECHEC"),
    etat("s3", "AUDIT_TECHNIQUE", "EN_FILE"),
    etat("s4", "AUDIT_TECHNIQUE", "EN_COURS"),
    etat("s5", "AUDIT_TECHNIQUE", "INDISPONIBLE"),
    etat("s6", "AUDIT_TECHNIQUE", "OK"),
    etat("s1", "AGENT_SEO", "ECHEC"), // autre action : ne doit pas influencer
  );

  it("sépare relances (échecs) et lancements manuels, écarte en travail et indisponibles", () => {
    const plan = planifierLancement("AUDIT_TECHNIQUE", ["s1", "s2", "s3", "s4", "s5", "s6"], idx);
    expect(plan.appels).toEqual([
      { declencheur: "RELANCE", siteIds: ["s2"] },
      { declencheur: "MANUEL", siteIds: ["s1", "s6"] },
    ]);
    expect(plan.ignores).toEqual([
      { siteId: "s3", raison: "EN_COURS" },
      { siteId: "s4", raison: "EN_COURS" },
      { siteId: "s5", raison: "INDISPONIBLE" },
    ]);
  });

  it("seulement des lancements manuels : un seul appel", () => {
    expect(planifierLancement("AUDIT_TECHNIQUE", ["s1", "s6"], idx).appels).toEqual([{ declencheur: "MANUEL", siteIds: ["s1", "s6"] }]);
  });

  it("seulement des relances : un seul appel RELANCE", () => {
    expect(planifierLancement("AUDIT_TECHNIQUE", ["s2"], idx).appels).toEqual([{ declencheur: "RELANCE", siteIds: ["s2"] }]);
  });

  it("tout écarté : aucun appel", () => {
    const plan = planifierLancement("AUDIT_TECHNIQUE", ["s3", "s5"], idx);
    expect(plan.appels).toEqual([]);
    expect(plan.ignores).toHaveLength(2);
  });

  it("liste vide : rien", () => {
    expect(planifierLancement("AUDIT_TECHNIQUE", [], idx)).toEqual({ appels: [], ignores: [] });
  });
});

// ── Sites ────────────────────────────────────────────────────

describe("construireLignes", () => {
  const dossiers = [{ id: "d1", name: "Clients" }];

  it("une ligne par site non archivé, dans l'ordre reçu, avec le nom du dossier", () => {
    const lignes = construireLignes(
      [
        { id: "a", name: "Alliance", domain: "alliance.net", folderId: "d1", archived: false },
        { id: "b", name: "Beta", domain: "beta.fr", folderId: null, archived: false },
        { id: "c", name: "Archive", domain: "archive.fr", folderId: "d1", archived: true },
        { id: "d", name: "Orphelin", domain: "orph.fr", folderId: "inconnu", archived: false },
      ],
      dossiers,
    );
    expect(lignes).toEqual([
      { id: "a", name: "Alliance", domain: "alliance.net", dossier: "Clients" },
      { id: "b", name: "Beta", domain: "beta.fr", dossier: null },
      { id: "d", name: "Orphelin", domain: "orph.fr", dossier: null },
    ]);
  });

  it("aucun site : liste vide", () => {
    expect(construireLignes([], dossiers)).toEqual([]);
  });
});

describe("lignesDepuisEtats", () => {
  it("repli : un identifiant unique par site, trié, nom = identifiant", () => {
    const lignes = lignesDepuisEtats([
      etat("s2", "AUDIT_TECHNIQUE", "OK"),
      etat("s10", "AUDIT_TECHNIQUE", "OK"),
      etat("s1", "AGENT_SEO", "ECHEC"),
      etat("s2", "AGENT_SEO", "JAMAIS"),
    ]);
    expect(lignes).toEqual([
      { id: "s1", name: "s1", domain: "", dossier: null },
      { id: "s10", name: "s10", domain: "", dossier: null },
      { id: "s2", name: "s2", domain: "", dossier: null },
    ]);
  });

  it("aucun état : aucune ligne", () => {
    expect(lignesDepuisEtats([])).toEqual([]);
  });
});

// ── Erreurs ──────────────────────────────────────────────────

describe("noteDevisAction", () => {
  it("précise le coût de l'Agent SEO, rien pour les autres actions", () => {
    expect(noteDevisAction("AGENT_SEO")).toBe("Coût Claude non estimable à l'avance, couvert par le budget de l'agent SEO.");
    expect(noteDevisAction("POSITIONS_RELEVE")).toBeNull();
  });
});

describe("texteErreurCentre", () => {
  const repli = "Le lancement a échoué.";

  it("501 : message dédié « pas encore en service »", () => {
    expect(texteErreurCentre(new ApiError(501, "Non implémenté"), repli)).toBe(TEXTE_NON_LIVRE);
  });

  it("message précis du serveur : conservé", () => {
    expect(texteErreurCentre(new ApiError(400, "Choisissez au moins un site."), repli)).toBe("Choisissez au moins un site.");
  });

  it("message générique « Erreur 500 » : repli", () => {
    expect(texteErreurCentre(new ApiError(500, "Erreur 500"), repli)).toBe(repli);
  });

  it("coupure réseau (TypeError « Failed to fetch ») : texte français, pas l'anglais du navigateur", () => {
    expect(texteErreurCentre(new TypeError("Failed to fetch"), repli)).toBe("Le serveur ne répond pas. Vérifiez votre connexion.");
  });

  it("Error quelconque : repli, son message n'est pas affiché", () => {
    expect(texteErreurCentre(new Error("boom interne"), repli)).toBe(repli);
  });

  it("valeur qui n'est pas une erreur : repli", () => {
    expect(texteErreurCentre("boum", repli)).toBe(repli);
    expect(texteErreurCentre(null, repli)).toBe(repli);
  });
});

describe("filtres des chiffres du haut", () => {
  const sites = [
    { id: "a", name: "A", domain: "a.ci", dossier: null },
    { id: "b", name: "B", domain: "b.ci", dossier: null },
  ];
  const actions = [{ id: "AUDIT_TECHNIQUE" }] as unknown as Parameters<typeof filtrerSites>[2];
  const index = new Map([["a|AUDIT_TECHNIQUE", { siteId: "a", actionId: "AUDIT_TECHNIQUE" as const, statut: "EN_FILE" as const }]]);
  const vide = { texte: "", problemesSeulement: false };

  it("pose un seul filtre à la fois et le retire au second clic", () => {
    const echecs = basculerFiltreCompteur(vide, "echecs");
    expect(filtreCompteurActif(echecs)).toBe("echecs");
    const jamais = basculerFiltreCompteur(echecs, "jamais");
    expect(filtreCompteurActif(jamais)).toBe("jamais");
    expect(jamais.problemesSeulement).toBe(false);
    expect(filtreCompteurActif(basculerFiltreCompteur(jamais, "jamais"))).toBeNull();
    expect(filtresActifs(jamais)).toBe(true);
  });

  it("garde les sites concernés", () => {
    const ids = (cle: "enCours" | "jamais" | "indisponibles") =>
      filtrerSites(sites, basculerFiltreCompteur(vide, cle), actions, index).map((s) => s.id);
    expect(ids("enCours")).toEqual(["a"]);
    expect(ids("jamais")).toEqual(["b"]);
    expect(ids("indisponibles")).toEqual([]);
  });

  it("limite l'affichage à une rubrique, ou tout si elle n'existe pas", () => {
    const groupes = [
      { id: "audit", libelle: "Audit", actions: [] },
      { id: "positions", libelle: "Positions", actions: [] },
    ];
    expect(groupesAffiches(groupes, "positions").map((g) => g.id)).toEqual(["positions"]);
    expect(groupesAffiches(groupes, "toutes")).toHaveLength(2);
    expect(groupesAffiches(groupes, "disparue")).toHaveLength(2);
  });
});

describe("cellules : aucun nom de réglage affiché", () => {
  const cellule = (statut: string, champs: object) => ({ siteId: "s1", actionId: "vitesse", statut, ...champs }) as never;
  it("raison d'indisponibilité et info-bulle reformulées", () => {
    const etat = cellule("INDISPONIBLE", { raisonIndisponible: MESSAGE_CLE_PAGESPEED_ABSENTE });
    expect(detailCellule(etat)).toMatch(/PageSpeed .* n'est pas configurée/);
    expect(texteInfoCellule(etat)).not.toContain("PAGESPEED_API_KEY");
  });
  it("une exécution réussie ou partielle n'est jamais présentée comme une erreur", () => {
    expect(detailCellule(cellule("SUCCES", { message: "Terminé, voir SEO_AI_VISIBILITY_MODELS" }))).toBe("Terminé, voir un réglage du serveur");
    expect(detailCellule(cellule("ECHEC", { message: "SEO_AI_VISIBILITY_MODELS vide" }))).toBe("Un réglage du serveur vide");
    expect(detailCellule(cellule("JAMAIS", {}))).toBeNull();
  });
});
