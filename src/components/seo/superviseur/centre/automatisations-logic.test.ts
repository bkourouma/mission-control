import { describe, expect, it } from "vitest";
import { CENTRE_ACTIONS, CENTRE_ACTIONS_LISTE } from "@/lib/seo/superviseur/centre/registre";
import { regleBodySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreRegleAuto } from "@/lib/seo/superviseur/centre/types";
import {
  actionsDisponiblesPourSite,
  aChange,
  aDesErreurs,
  estPayante,
  exceptionsDeSite,
  explicationNonAutomatisable,
  formatDateRegle,
  formVersCorps,
  FREQUENCES,
  frequenceVersSelection,
  fusionnerRegle,
  libelleCout,
  libelleFrequence,
  messageBlocageActivation,
  parseHeures,
  parsePlafond,
  peutActiver,
  regleParDefaut,
  regleVersForm,
  remplacerRegle,
  retirerRegle,
  validerForm,
  varianteBadgeCout,
  EXPLICATION_GENERIQUE,
  resumeEffet,
} from "./automatisations-logic";

const gratuite = CENTRE_ACTIONS.AUDIT_TECHNIQUE;
const payante = CENTRE_ACTIONS.POSITIONS_RELEVE;

const regle = (p: Partial<CentreRegleAuto> = {}): CentreRegleAuto => ({
  siteId: null,
  actionId: "AUDIT_TECHNIQUE",
  active: true,
  intervalleHeures: 168,
  relanceAuto: true,
  maxRelances: 2,
  prochaineExecution: null,
  derniereExecution: null,
  echecsConsecutifs: 0,
  ...p,
});

describe("fréquences", () => {
  it("libellés", () => {
    expect(libelleFrequence(6)).toBe("Toutes les 6 h");
    expect(libelleFrequence(12)).toBe("Toutes les 12 h");
    expect(libelleFrequence(24)).toBe("Chaque jour");
    expect(libelleFrequence(168)).toBe("Chaque semaine");
    expect(libelleFrequence(336)).toBe("Toutes les 2 semaines");
    expect(libelleFrequence(720)).toBe("Chaque mois");
    expect(libelleFrequence(5)).toBe("Toutes les 5 h");
  });
  it("sélection", () => {
    for (const f of FREQUENCES) expect(frequenceVersSelection(f.heures)).toBe(f.value);
    expect(frequenceVersSelection(100)).toBe("perso");
  });
  it("parseHeures", () => {
    expect(parseHeures("1")).toBe(1);
    expect(parseHeures(" 8760 ")).toBe(8760);
    for (const t of ["0", "8761", "-3", "1.5", "abc", "", "1e3"]) expect(parseHeures(t)).toBeNull();
  });
  it("parsePlafond", () => {
    expect(parsePlafond("2,5")).toBe(2.5);
    expect(parsePlafond("0")).toBe(0);
    expect(parsePlafond("-1")).toBe(-1);
    expect(parsePlafond("")).toBeNull();
    expect(parsePlafond("abc")).toBeNull();
  });
});

describe("coûts", () => {
  it("payante / libellés", () => {
    expect(estPayante("GRATUIT")).toBe(false);
    for (const c of ["DATAFORSEO", "IA", "CLAUDE"] as const) expect(estPayante(c)).toBe(true);
    expect(libelleCout("GRATUIT")).toBe("Gratuit");
    expect(libelleCout("DATAFORSEO")).toBe("DataForSEO");
    expect(varianteBadgeCout("GRATUIT")).toBe("secondary");
    expect(varianteBadgeCout("CLAUDE")).toBe("outline");
  });
});

describe("défauts H1/H3 et fusion", () => {
  it("gratuite active, payante inactive", () => {
    const g = regleParDefaut(gratuite);
    expect(g).toMatchObject({ active: true, intervalleHeures: 168, relanceAuto: true, maxRelances: 2, siteId: null });
    expect(g.maxCostUsd).toBeUndefined();
    expect(regleParDefaut(payante).active).toBe(false);
  });
  it("fusion : site > globale > défaut", () => {
    const g = regle({ intervalleHeures: 24 });
    const s = regle({ siteId: "s1", intervalleHeures: 12 });
    expect(fusionnerRegle(g, s, gratuite)).toEqual({ regle: s, origine: "site" });
    expect(fusionnerRegle(g, undefined, gratuite)).toEqual({ regle: g, origine: "globale" });
    const d = fusionnerRegle(undefined, undefined, gratuite);
    expect(d.origine).toBe("defaut");
    expect(d.regle.active).toBe(true);
  });
});

describe("validation", () => {
  const base = () => regleVersForm(regleParDefaut(gratuite));
  const basePayante = () => regleVersForm(regleParDefaut(payante));

  it("gratuite par défaut valide", () => {
    expect(aDesErreurs(validerForm(base(), gratuite))).toBe(false);
  });
  it("payante active sans plafond refusée", () => {
    const f = { ...basePayante(), active: true };
    const e = validerForm(f, payante);
    expect(e.activation).toBe(messageBlocageActivation(payante));
    expect(peutActiver(f, payante)).toBe(false);
  });
  it("payante inactive sans plafond acceptée", () => {
    expect(aDesErreurs(validerForm(basePayante(), payante))).toBe(false);
  });
  it.each(["0", "-2", "abc", "10001"])("plafond invalide %s", (p) => {
    const e = validerForm({ ...basePayante(), active: true, plafond: p }, payante);
    expect(e.plafond).toBeTruthy();
    expect(peutActiver({ ...basePayante(), plafond: p }, payante)).toBe(false);
  });
  it("plafond valide", () => {
    const f = { ...basePayante(), active: true, plafond: "1,5" };
    expect(aDesErreurs(validerForm(f, payante))).toBe(false);
    expect(peutActiver(f, payante)).toBe(true);
  });
  it("gratuite : peutActiver toujours", () => {
    expect(peutActiver(base(), gratuite)).toBe(true);
    expect(messageBlocageActivation(gratuite)).toBe("");
  });
  it("relances hors 0-5", () => {
    for (const r of ["6", "-1", "1.5", "", "x"]) expect(validerForm({ ...base(), maxRelances: r }, gratuite).relances).toBeTruthy();
    for (const r of ["0", "5"]) expect(validerForm({ ...base(), maxRelances: r }, gratuite).relances).toBeUndefined();
  });
  it("intervalle hors 1-8760", () => {
    for (const h of ["0", "8761", "", "2,5"]) {
      expect(validerForm({ ...base(), frequence: "perso", heuresPerso: h }, gratuite).intervalle).toBeTruthy();
    }
    expect(validerForm({ ...base(), frequence: "perso", heuresPerso: "100" }, gratuite).intervalle).toBeUndefined();
  });
});

describe("formVersCorps", () => {
  it("gratuite : maxCostUsd nul, même avec un plafond saisi", () => {
    const f = { ...regleVersForm(regleParDefaut(gratuite)), plafond: "5" };
    const b = formVersCorps("s1", "AUDIT_TECHNIQUE", f, gratuite);
    expect(b.maxCostUsd).toBeNull();
    expect(regleBodySchema.safeParse(b).success).toBe(true);
  });
  it("payante : nombre, ou nul si vide ; passe le schéma", () => {
    const f = { ...regleVersForm(regleParDefaut(payante)), active: true, plafond: "2,50" };
    const b = formVersCorps(null, "POSITIONS_RELEVE", f, payante);
    expect(b.maxCostUsd).toBe(2.5);
    expect(regleBodySchema.safeParse(b).success).toBe(true);
    const vide = formVersCorps(null, "POSITIONS_RELEVE", { ...f, active: false, plafond: "" }, payante);
    expect(vide.maxCostUsd).toBeNull();
    expect(regleBodySchema.safeParse(vide).success).toBe(true);
  });
  it("fréquence personnalisée", () => {
    const f = { ...regleVersForm(regleParDefaut(gratuite)), frequence: "perso", heuresPerso: "100" };
    expect(formVersCorps("s1", "AUDIT_TECHNIQUE", f, gratuite).intervalleHeures).toBe(100);
  });
  it("tous les défauts du registre produisent un corps valide", () => {
    for (const d of CENTRE_ACTIONS_LISTE.filter((x) => x.automatisable)) {
      const f = regleVersForm(regleParDefaut(d));
      expect(regleBodySchema.safeParse(formVersCorps(null, d.id, f, d)).success).toBe(true);
    }
  });
});

describe("aChange et regleVersForm", () => {
  it("détecte les changements", () => {
    const r = regle({ intervalleHeures: 100, maxCostUsd: 3 });
    const init = regleVersForm(r);
    expect(init.frequence).toBe("perso");
    expect(init.heuresPerso).toBe("100");
    expect(init.plafond).toBe("3");
    expect(aChange(init, { ...init })).toBe(false);
    expect(aChange(init, { ...init, active: !init.active })).toBe(true);
    expect(aChange(init, { ...init, plafond: "4" })).toBe(true);
    expect(aChange(init, { ...init, plafond: "3.0" })).toBe(false);
    expect(aChange(init, { ...init, maxRelances: "3" })).toBe(true);
    expect(aChange(init, { ...init, heuresPerso: "101" })).toBe(true);
  });
});

describe("exceptions et doublons", () => {
  const regles = [
    regle(),
    regle({ siteId: "*", actionId: "VITESSE_PAGESPEED" }),
    regle({ siteId: "b", actionId: "AUDIT_TECHNIQUE" }),
    regle({ siteId: "a", actionId: "VITESSE_PAGESPEED" }),
    regle({ siteId: "a", actionId: "AUDIT_TECHNIQUE" }),
  ];
  it("exceptionsDeSite exclut les globales et trie", () => {
    expect(exceptionsDeSite(regles).map((r) => `${r.siteId}:${r.actionId}`)).toEqual([
      "a:AUDIT_TECHNIQUE",
      "a:VITESSE_PAGESPEED",
      "b:AUDIT_TECHNIQUE",
    ]);
  });
  it("actionsDisponiblesPourSite évite les doublons et les non automatisables", () => {
    const ids = actionsDisponiblesPourSite(regles, "a", CENTRE_ACTIONS_LISTE).map((d) => d.id);
    expect(ids).not.toContain("AUDIT_TECHNIQUE");
    expect(ids).not.toContain("VITESSE_PAGESPEED");
    expect(ids).not.toContain("PASSAGE_SUPERVISEUR");
    expect(ids).toContain("POSITIONS_RELEVE");
    expect(actionsDisponiblesPourSite(regles, "b", CENTRE_ACTIONS_LISTE).map((d) => d.id)).toContain("VITESSE_PAGESPEED");
  });
  it("remplacerRegle remplace ou ajoute", () => {
    const maj = regle({ siteId: "a", actionId: "AUDIT_TECHNIQUE", intervalleHeures: 6 });
    const r = remplacerRegle(regles, maj);
    expect(r).toHaveLength(regles.length);
    expect(r.filter((x) => x.siteId === "a" && x.actionId === "AUDIT_TECHNIQUE")[0].intervalleHeures).toBe(6);
    const globale = remplacerRegle(regles, regle({ siteId: null, intervalleHeures: 6 }));
    expect(globale).toHaveLength(regles.length);
    expect(remplacerRegle(regles, regle({ siteId: "z" }))).toHaveLength(regles.length + 1);
  });
  it("retirerRegle retire la règle de site ou la globale, sans toucher aux autres", () => {
    const liste = [
      regle({ siteId: null, actionId: "AUDIT_TECHNIQUE" }),
      regle({ siteId: "a", actionId: "AUDIT_TECHNIQUE" }),
      regle({ siteId: "b", actionId: "AUDIT_TECHNIQUE" }),
      regle({ siteId: "a", actionId: "POSITIONS_RELEVE" }),
    ];
    const sansA = retirerRegle(liste, "AUDIT_TECHNIQUE", "a");
    expect(sansA).toHaveLength(3);
    expect(sansA.some((r) => r.siteId === "a" && r.actionId === "AUDIT_TECHNIQUE")).toBe(false);
    const sansGlobale = retirerRegle(liste, "AUDIT_TECHNIQUE", null);
    expect(sansGlobale).toHaveLength(3);
    expect(sansGlobale.some((r) => r.siteId === null)).toBe(false);
    expect(retirerRegle(liste, "AUDIT_TECHNIQUE", "zz")).toHaveLength(4);
  });
});

describe("textes", () => {
  it("explications", () => {
    expect(explicationNonAutomatisable("PASSAGE_SUPERVISEUR")).toBe("Déjà exécuté chaque heure par le superviseur.");
    expect(explicationNonAutomatisable("SEARCH_CONSOLE_SYNC")).toContain("chaque heure");
    expect(explicationNonAutomatisable("AGENT_SEO")).toBe("Planifiée par l'autopilote de l'agent SEO.");
    expect(explicationNonAutomatisable("INCONNU")).toBe(EXPLICATION_GENERIQUE);
  });
  it("dates", () => {
    expect(formatDateRegle(null)).toBe("—");
    expect(formatDateRegle(undefined)).toBe("—");
    expect(formatDateRegle("pas une date")).toBe("—");
    expect(formatDateRegle("2026-11-30T10:00:00Z")).toMatch(/2026/);
  });
});

describe("relances désactivées", () => {
  it("ne valide pas le nombre de relances quand la relance auto est décochée", () => {
    const def = CENTRE_ACTIONS.AUDIT_TECHNIQUE;
    const form = { ...regleVersForm(regleParDefaut(def)), relanceAuto: false, maxRelances: "abc" };
    expect(validerForm(form, def).relances).toBeUndefined();
    expect(validerForm({ ...form, relanceAuto: true }, def).relances).toBeDefined();
  });
});

describe("resumeEffet", () => {
  const gratuite = { id: "AUDIT_TECHNIQUE", libelle: "Audit technique", cout: "GRATUIT", automatisable: true, intervalleParDefautHeures: 168 } as const;
  const payante = { id: "POSITIONS_RELEVE", libelle: "Relevé de positions", cout: "DATAFORSEO", automatisable: true, intervalleParDefautHeures: 168 } as const;
  const base = { active: true, frequence: "168", heuresPerso: "", plafond: "", relanceAuto: true, maxRelances: "2" };

  it("dit ce qui se lance, à quelle fréquence et où", () => {
    expect(resumeEffet(base, gratuite, "sur tous vos sites")).toBe(
      "Active : se lance toute seule, chaque semaine, sur tous vos sites. Après un échec, jusqu'à 2 nouveaux essais.",
    );
  });
  it("rappelle le plafond d'une action payante, ou son absence", () => {
    expect(resumeEffet({ ...base, plafond: "2,5", relanceAuto: false }, payante, "sur A")).toContain("au plus 2,5 $ de dépense par lancement");
    expect(resumeEffet(base, payante, "sur A")).toContain("plafond");
  });
  it("désactivée : rien ne part seul", () => {
    expect(resumeEffet({ ...base, active: false }, gratuite, "sur A")).toContain("rien ne se lance tout seul sur A");
  });
});
