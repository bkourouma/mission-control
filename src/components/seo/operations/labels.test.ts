import { describe, expect, it } from "vitest";
import { SeoSyncSource, SeoSyncStatus } from "@/generated/prisma/enums";
import { AUTOPILOT_RULES } from "@/lib/seo/autopilote/types";
import { estCode, estConnu, humaniserDonnees, humaniserTexte, libelle, repliCode } from "./labels";

const CODE_BRUT = /\b[A-Z0-9]+_[A-Z0-9_]+\b/;

describe("libelle", () => {
  const attendus: Record<string, string> = {
    KILL_SWITCH: "Autopilote coupé",
    SITE_DISABLED: "Autopilote coupé pour ce site",
    REPO_NOT_LINKED: "Dépôt non relié",
    GA4: "Google Analytics",
    GSC: "Search Console",
    SUCCESS: "Réussie",
    FAILED: "Échouée",
    ERROR: "Échouée",
    RUNNING: "En cours",
    PENDING: "En attente",
    QUEUED: "En attente",
    WAITING: "En attente",
    DONE: "Traitement terminé",
    CANCELLED: "Annulée",
    RETRYING: "Nouvelle tentative prévue",
    REQUESTED: "Demandée",
    MEASURED: "Mesure obtenue",
    CACHED: "Résultat antérieur réutilisé",
    SITE_QUALIFICATION: "Préparation du site",
    URL_INSPECTION: "Inspection d’une page",
    SEO_AUDIT: "Audit technique",
    PAGE_PROBE: "Pages importantes",
    AI_VISIBILITY: "Visibilité IA",
    WORDPRESS: "WordPress",
    NEXTJS: "Next.js",
    UNKNOWN: "Indéterminé",
    WORDPRESS_PUBLISH: "Publication WordPress",
    DETERMINISTIC_METADATA: "Métadonnées ciblées",
    FORM_SUBMISSIONS: "Formulaires reçus (non qualifiés)",
    QUALIFIED_LEADS: "Leads qualifiés",
    NO_OBSERVED_EFFECT: "Sans effet observé",
    INSUFFICIENT_DATA: "Données insuffisantes",
    ROLLED_BACK: "Remise en brouillon",
    NEEDS_REVIEW: "À revoir",
    WORKFLOW_FAILED: "Déploiement échoué",
    CAP_MERGES_PER_DAY: "Plafond de fusions du jour atteint",
    CI_NOT_GREEN: "Contrôles automatiques non réussis",
    MERGE_TOKEN_MISSING: "Jeton de fusion absent",
    publish: "Publié",
    draft: "Brouillon",
  };
  for (const [code, texte] of Object.entries(attendus)) {
    it(`${code} → ${texte}`, () => {
      expect(libelle(code)).toBe(texte);
      expect(libelle(code)).not.toMatch(CODE_BRUT);
    });
  }
  it("tient compte du contexte quand un code a plusieurs sens", () => {
    expect(libelle("VERIFIED")).toBe("Version vérifiée");
    expect(libelle("VERIFIED", "publication")).toBe("Publication vérifiée");
    expect(libelle("PASS", "indexation")).toBe("Indexée");
  });
  it("valeur absente ou texte libre", () => {
    expect(libelle(null)).toBe("Non renseigné");
    expect(libelle("")).toBe("Non renseigné");
    expect(libelle("Jeton GitHub de lecture absent")).toBe("Jeton GitHub de lecture absent");
  });
});

describe("repli pour un code inconnu", () => {
  it("jamais de MAJUSCULES_AVEC_TIRET_BAS", () => {
    expect(libelle("SOME_NEW_CODE")).toBe("Some new code");
    expect(libelle("BRAND_NEW")).not.toMatch(CODE_BRUT);
    expect(libelle("MYSTERY")).toBe("Mystery");
    expect(repliCode("A__B")).toBe("A b");
  });
  it("reconnaît les codes et pas le texte ordinaire", () => {
    expect(estCode("SOME_CODE")).toBe(true);
    expect(estCode("Some code")).toBe(false);
    expect(estCode("https://exemple.fr/A_B")).toBe(false);
  });
});

describe("humaniserTexte", () => {
  it("remplace les codes connus glissés dans une phrase", () => {
    expect(humaniserTexte("Échec : REPO_NOT_LINKED sur le site")).toBe("Échec : Dépôt non relié sur le site");
    expect(humaniserTexte(null)).toBe("");
  });
  it("ne montre pas un nom de variable du serveur", () => {
    expect(humaniserTexte("La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY).")).toMatch(/^La clé d'accès à Bing Webmaster Tools n'est pas configurée/);
    expect(humaniserTexte("Accès refusé : vérifiez GITHUB_TOKEN")).toBe("Accès refusé : vérifiez un réglage du serveur");
  });
  it("ne touche pas un identifiant libre (ni un chemin, un dépôt ou une clé)", () => {
    expect(humaniserTexte("Variable SOME_NEW_CODE inconnue")).toBe("Variable SOME_NEW_CODE inconnue");
    expect(humaniserTexte("voir /FAQ_PAGE et acme/SITE_V2")).toBe("voir /FAQ_PAGE et acme/SITE_V2");
    expect(humaniserTexte("clé Ab3-S6YG_PDI_xY")).toBe("clé Ab3-S6YG_PDI_xY");
  });
});

describe("humaniserDonnees", () => {
  it("laisse intacte une clé de connexion base64url", () => {
    const cle = "Ab3-S6YG_PDI_xY";
    expect(humaniserDonnees({ source: { id: "s1" }, token: cle })).toEqual({ source: { id: "s1" }, token: cle });
    expect(humaniserDonnees({ webhook: cle })).toEqual({ webhook: cle });
    expect(humaniserDonnees(cle)).toBe(cle);
  });
  it("un bloc avec une clé nommée « clé » (cle, cles, clés) reste brut ; « article » ou « cleanUrl » ne déclenchent pas la règle", () => {
    for (const nom of ["clé", "cle", "cles", "clés", "cléWebhook", "webhookCle"]) {
      expect(humaniserDonnees({ [nom]: "x", status: "DONE" })).toEqual({ [nom]: "x", status: "DONE" });
      // SUCCESS est dans la table : sans la règle, il serait traduit en « Réussie ».
      expect(humaniserDonnees({ [nom]: "x", status: "SUCCESS" })).toEqual({ [nom]: "x", status: "SUCCESS" });
    }
    for (const nom of ["article", "cleanUrl", "uncle"]) {
      expect(humaniserDonnees({ [nom]: "x", status: "SUCCESS" })).toEqual({ [nom]: "x", status: "Réussie" });
    }
  });
  it("laisse intacts noms d'événement, dépôts et URL", () => {
    const donnees = { eventName: "LEAD_FORM", repo: "acme/SITE_V2", url: "/FAQ_PAGE", path: "https://a.fr/X_Y" };
    expect(humaniserDonnees(donnees)).toEqual(donnees);
  });
  it("traduit la valeur des champs d'état connus, jamais les clés", () => {
    expect(humaniserDonnees({ status: "SUCCESS" })).toEqual({ status: "Réussie" });
    const sortie = humaniserDonnees({ MEASURED_AT_STATE: "SUCCESS", state: "ROLLED_BACK", liste: ["PAGE_FETCH_FAILED"], n: 3 });
    expect(Object.keys(sortie as object)).toEqual(["MEASURED_AT_STATE", "state", "liste", "n"]);
    expect(sortie).toMatchObject({ MEASURED_AT_STATE: "SUCCESS", state: "Remise en brouillon", liste: ["PAGE_FETCH_FAILED"], n: 3 });
  });
  it("une valeur inconnue d'un champ d'état reste telle quelle", () => {
    expect(humaniserDonnees({ status: "SOME_NEW_CODE", kind: "https://a.fr/X_Y" })).toEqual({ status: "SOME_NEW_CODE", kind: "https://a.fr/X_Y" });
  });
  it("traduit les listes de codes connus des champs de preuves", () => {
    expect(humaniserDonnees({ signals: ["PAGE_FETCH_FAILED", "AUTRE_INCONNU"], manques: [] })).toEqual({
      signals: ["Page inaccessible", "AUTRE_INCONNU"],
      manques: [],
    });
  });
  it("un bloc contenant un secret n'est pas transformé, à toute profondeur", () => {
    const bloc = { status: "SUCCESS", imbrique: [{ apiKey: "A_B_C", state: "RUNNING" }] };
    expect(humaniserDonnees(bloc)).toEqual(bloc);
    const bloc2 = { secret: "X_Y", status: "FAILED" };
    expect(humaniserDonnees(bloc2)).toEqual(bloc2);
  });
});

describe("couverture des valeurs affichées", () => {
  // Chaque groupe cite sa source ; une valeur absente de la table fait échouer ce test.
  const groupes: Record<string, readonly string[]> = {
    // src/lib/seo/autopilote/types.ts : AUTOPILOT_RULES (raison d'inactivité de l'autopilote)
    "règles de l'autopilote": AUTOPILOT_RULES,
    // src/generated/prisma/enums.ts : SeoSyncSource et SeoSyncStatus (écran, section synchronisations)
    "sources de synchronisation": Object.values(SeoSyncSource),
    "états de synchronisation": Object.values(SeoSyncStatus),
    // src/lib/seo/autopilote/types.ts:432-439 : DEPLOY_STATES, POST_DEPLOY_STATES, ROLLBACK_STATES
    "déploiement et retour arrière": ["WAITING", "RUNNING", "SUCCEEDED", "FAILED", "TIMEOUT", "NO_WORKFLOW", "PENDING", "PASSED", "PR_OPEN", "MERGED", "DONE"],
    // src/lib/seo/operations/queue.ts:10 : COLLECTION_KINDS (type de tâche et de planification)
    "types de collecte": ["AI_VISIBILITY", "BACKLINKS", "AUDIT", "SPEED", "POSITIONS", "URL_INSPECTION", "PAGE_PROBE", "SITE_QUALIFICATION", "BUSINESS_EVENTS"],
    // src/lib/seo/operations/queue.ts : statuts des tâches ; ai-visibility/service.ts:919 : CANCEL_REQUESTED
    "statuts de tâche": ["QUEUED", "RUNNING", "WAITING", "DONE", "FAILED", "CANCELLED"],
    // queue.ts, collectes-*.ts, ai-visibility/service.ts : étapes de collecte
    "étapes de collecte": ["REQUESTED", "DISPATCHING", "AMBIGUOUS", "MEASURED", "CACHED", "UNAVAILABLE", "MODEL_UNAVAILABLE", "CANCELLED", "CANCEL_REQUESTED", "FAILED"],
    // src/lib/seo/operations/deploiements.ts:27,203-223 : états d'observation d'un déploiement
    "observation de déploiement": ["WAITING", "CHECKING", "WORKFLOW_FAILED", "VERIFIED", "REGRESSION"],
    // src/lib/seo/operations/effets.ts, effets-bilan.ts:63 : états de mesure d'effet
    "mesure d'effet": ["WAITING", "BASELINE", "MEASURING", "MEASURED", "INSUFFICIENT_DATA", "INSUFFICIENT", "NO_OBSERVED_EFFECT", "BENEFIT", "DEGRADATION"],
    // src/lib/seo/operations/business.ts:775 et business-core.ts : états d'une source métier
    "sources métier": ["NOT_CONFIGURED", "OBSERVED", "ZERO_OBSERVED", "COVERED", "MISSING", "PARTIAL", "FAILED", "GA4", "WEBHOOK", "CRM"],
    // src/lib/seo/operations/business-core.ts:6 : BUSINESS_METRICS
    "objectifs métier": ["QUALIFIED_LEADS", "SALES", "REGISTRATIONS", "ORGANIC_CONVERSIONS", "FORM_SUBMISSIONS"],
    // src/lib/seo/operations/connaissances.ts:8 : types de faits métier
    "faits métier": ["OFFER", "PRICE", "FEATURE", "MARKET", "REFERENCE", "FORBIDDEN"],
    // src/lib/seo/operations/capacites.ts:7
    "capacités": ["CODE", "WORDPRESS_PUBLISH", "DETERMINISTIC_METADATA"],
    // src/lib/seo/operations/publication.ts : statuts de publication WordPress
    "publication": ["PREPARED", "PUBLISHING", "VERIFIED", "ROLLED_BACK", "NEEDS_REVIEW", "RETRY", "FAILED", "VALIDATED"],
    // src/lib/seo/operations/editorial-plan.ts : décisions éditoriales
    "décisions éditoriales": ["ENRICH", "MERGE", "INTERNAL_LINKS", "CREATE", "WAIT"],
    // src/lib/seo/operations/preuves.ts : sources d'une preuve
    "sources de preuve": ["AUDIT", "ALERT", "SEARCH_CONSOLE", "IDEA", "AGENT", "POSITIONS", "SUPERVISOR"],
    // src/lib/seo/operations/qualification*.ts : technologies détectées et observations
    "technologies": ["WORDPRESS", "NEXTJS", "REACT", "NODE", "UNKNOWN", "CMS"],
    // src/lib/seo/operations/qualification-discovery.ts:16 : DiscoveryState
    "états de détection": ["DECLARED", "DETECTED", "CONFIRMED", "AMBIGUOUS"],
    // src/lib/seo/operations/diagnostic.ts : statut de diagnostic
    "diagnostic": ["SINGLE_HYPOTHESIS", "MULTIPLE_HYPOTHESES", "INSUFFICIENT_DATA"],
    // API Search Console : verdicts d'indexation (indexation-coverage.ts:30)
    "verdicts d'indexation": ["PASS", "FAIL", "NEUTRAL", "PARTIAL", "VERDICT_UNSPECIFIED"],
  };
  for (const [groupe, valeurs] of Object.entries(groupes)) {
    it(`${groupe} : tout a un libellé`, () => {
      const manquants = valeurs.filter((v) => !estConnu(v));
      expect(manquants).toEqual([]);
    });
  }
  it("les codes signalés par la relecture sont en français", () => {
    expect(libelle("CHECKING")).toBe("Vérification en cours");
    expect(libelle("CANCEL_REQUESTED")).toBe("Annulation demandée");
    expect(libelle("CMS")).toBe("Gestionnaire de contenu (CMS)");
  });
});
