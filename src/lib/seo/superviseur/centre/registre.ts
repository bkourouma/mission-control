import { CENTRE_ACTION_IDS, type CentreActionDef, type CentreActionDto, type CentreActionId } from "./types";

/** Lien vers une page d'un site : `/seo/{siteId}{suffixe}`. */
const lien = (suffixe: string) => (siteId: string) => `/seo/${encodeURIComponent(siteId)}${suffixe}`;

type Def = Omit<CentreActionDef, "lienRubrique" | "rubrique"> & { rubrique: { libelle: string; suffixe: string } };
const def = (d: Def): CentreActionDef => ({ ...d, lienRubrique: lien(d.rubrique.suffixe) });

/**
 * Registre des actions du centre. Les intervalles par défaut évitent de doubler les tâches de fond qui existent déjà :
 * le passage du superviseur (`supervisorTick`, toutes les heures), la synchronisation Search Console, l'actualisation des idées
 * (`refreshIdeasTick`) et les rapports programmés (planification propre à chaque rapport) restent gérés par leur tick ;
 * ils ne sont donc pas `automatisable` ici (le lot B peut en décider autrement après vérification).
 */
export const CENTRE_ACTIONS: Record<CentreActionId, CentreActionDef> = {
  PASSAGE_SUPERVISEUR: def({
    id: "PASSAGE_SUPERVISEUR",
    libelle: "Passage du superviseur",
    description: "Relit les sources du site (audit, alertes, idées, Search Console, positions) et met à jour les recommandations.",
    rubrique: { libelle: "Recommandations", suffixe: "" },
    cout: "GRATUIT",
    mode: "ASYNC",
    devisRequis: false,
    automatisable: false, // `supervisorTick` passe déjà toutes les heures
    intervalleParDefautHeures: 1,
  }),
  AUDIT_TECHNIQUE: def({
    id: "AUDIT_TECHNIQUE",
    libelle: "Audit technique",
    description: "Explore le site et contrôle les problèmes techniques et de contenu.",
    rubrique: { libelle: "Audit", suffixe: "/audit" },
    cout: "GRATUIT",
    mode: "ASYNC",
    devisRequis: false,
    automatisable: true,
    intervalleParDefautHeures: 168,
  }),
  VITESSE_PAGESPEED: def({
    id: "VITESSE_PAGESPEED",
    libelle: "Mesure de vitesse (PageSpeed)",
    description: "Mesure la vitesse des pages suivies avec PageSpeed.",
    rubrique: { libelle: "Audit · Vitesse", suffixe: "/audit/vitesse" },
    cout: "GRATUIT",
    mode: "ASYNC",
    devisRequis: false,
    automatisable: true,
    intervalleParDefautHeures: 168,
  }),
  SEARCH_CONSOLE_SYNC: def({
    id: "SEARCH_CONSOLE_SYNC",
    libelle: "Synchronisation Search Console",
    description: "Importe les clics, impressions et requêtes de Google Search Console.",
    rubrique: { libelle: "Search Console", suffixe: "/search-console" },
    cout: "GRATUIT",
    mode: "ASYNC",
    devisRequis: false,
    automatisable: false, // la synchronisation est déjà planifiée toutes les heures
    intervalleParDefautHeures: 24,
  }),
  IDEES_ACTUALISER: def({
    id: "IDEES_ACTUALISER",
    libelle: "Actualiser les idées",
    description: "Recalcule les idées du plan d'actions à partir des données les plus récentes.",
    rubrique: { libelle: "Actions", suffixe: "/actions" },
    cout: "GRATUIT",
    mode: "SYNC",
    devisRequis: false,
    automatisable: false, // `refreshIdeasTick` s'en charge déjà
    intervalleParDefautHeures: 24,
  }),
  ORIGINALITE_PAGES: def({
    id: "ORIGINALITE_PAGES",
    libelle: "Originalité des pages publiées",
    description: "Analyse l'originalité du texte des pages publiées du site (calcul local, sans dépense).",
    rubrique: { libelle: "Originalité", suffixe: "/originalite" },
    cout: "GRATUIT", // aucun appel fournisseur payant dans src/lib/seo/page-originality
    mode: "ASYNC",
    devisRequis: false,
    automatisable: true,
    intervalleParDefautHeures: 336,
  }),
  POSITIONS_RELEVE: def({
    id: "POSITIONS_RELEVE",
    libelle: "Relevé de positions",
    description: "Relève les positions Google des mots-clés suivis (DataForSEO, payant).",
    rubrique: { libelle: "Positions", suffixe: "/positions" },
    cout: "DATAFORSEO",
    mode: "ASYNC",
    devisRequis: true,
    automatisable: true,
    intervalleParDefautHeures: 168,
  }),
  VISIBILITE_IA: def({
    id: "VISIBILITE_IA",
    libelle: "Relevé de visibilité IA",
    description: "Interroge des assistants IA avec vos questions types pour mesurer si le site est cité (payant).",
    rubrique: { libelle: "Visibilité IA", suffixe: "/visibilite-ia" },
    cout: "IA",
    mode: "ASYNC",
    devisRequis: true,
    automatisable: true,
    intervalleParDefautHeures: 336,
  }),
  BACKLINKS_RELEVE: def({
    id: "BACKLINKS_RELEVE",
    libelle: "Relevé de backlinks",
    description: "Relève les liens entrants du site et de ses concurrents (DataForSEO, payant).",
    rubrique: { libelle: "Backlinks", suffixe: "/backlinks" },
    cout: "DATAFORSEO",
    mode: "ASYNC",
    devisRequis: true,
    automatisable: true,
    intervalleParDefautHeures: 720,
  }),
  RAPPORTS_PRODUIRE: def({
    id: "RAPPORTS_PRODUIRE",
    libelle: "Produire les rapports SEO",
    description:
      "Produit les rapports SEO configurés du site pour leur période courante. Le résumé est rédigé par l'IA : coût négligeable, couvert par le plafond mensuel IA global (aucun devis nécessaire).",
    rubrique: { libelle: "Rapports", suffixe: "/rapports" },
    cout: "GRATUIT",
    mode: "SYNC",
    devisRequis: false,
    automatisable: false, // chaque rapport a sa propre planification
    intervalleParDefautHeures: 168,
  }),
  AGENT_SEO: def({
    id: "AGENT_SEO",
    libelle: "Analyse de l'Agent SEO",
    description: "Demande à Claude une analyse complète du site (exige un site Umami lié).",
    rubrique: { libelle: "Agent SEO", suffixe: "/agent" },
    cout: "CLAUDE",
    mode: "ASYNC",
    devisRequis: false,
    // Pas de planification ici : l'autopilote de l'Agent SEO planifie déjà les analyses Claude, et un plafond par lancement serait nominal
    // (le coût d'une analyse Claude n'est pas estimable à l'avance). Le lancement MANUEL reste permis.
    automatisable: false,
    intervalleParDefautHeures: 720,
  }),
};

/** Liste ordonnée des définitions. */
export const CENTRE_ACTIONS_LISTE: CentreActionDef[] = CENTRE_ACTION_IDS.map((id) => CENTRE_ACTIONS[id]);

/** Version sérialisable (sans fonction) du registre, pour la route `actions`. */
export function actionsSerialisables(): CentreActionDto[] {
  return CENTRE_ACTIONS_LISTE.map(({ lienRubrique: _lien, ...reste }) => {
    void _lien;
    return reste;
  });
}
