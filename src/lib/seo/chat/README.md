# Discussion avec le superviseur SEO : mode d'emploi des outils

Un modèle (OpenRouter, appels d'outils au format OpenAI) discute avec l'utilisateur et agit par des **outils**. Chaque lot ne touche que son dossier :
lot 1 moteur et routes (`src/lib/seo/chat/`, `src/app/api/seo/superviseur/chat/`), lot 2 `outils/lecture/`, lot 3 `outils/actions/`, lot 4 `outils/taches/`, lot 5 écran. Lot 6 : outils de lecture doublonnés retirés (voir « Structure et outils »).

Fichiers de référence : `types.ts` (statuts, limites, codes d'erreur), `outils/contrat.ts` (**lisez son en-tête : contrat et flux de confirmation**),
`outils/registre.ts`, `store.ts` (conversations, messages, journal d'audit des appels), `evenements.ts` (flux serveur -> navigateur), `masquage.ts`.

## Écrire un outil

1. Créez `outils/<votre dossier>/<nom>.ts`, exportez l'outil avec `definirOutil`, ajoutez-le à la liste de `outils/<votre dossier>/index.ts` (`OUTILS_LECTURE`, `OUTILS_ACTIONS` ou `OUTILS_TACHES`). Renseignez son `groupe` (obligatoire, voir « Groupes d'outils »).
2. Nom en `snake_case` français (`lire_positions`), schéma zod à la racine `z.object`, **tous les champs requis** : un champ facultatif s'écrit `.nullable()`, jamais `.optional()`, `.default()` ni `.transform()`.
3. Le site visé s'appelle `siteId` (ou `siteIds`) à la racine : le serveur refuse un autre site que celui de la conversation.

### Outil de lecture (exemple)
```ts
export const lireMotsCles = definirOutil({
  nom: "lire_mots_cles",
  libelle: "Lecture des mots-clés",
  description: "Liste les mots-clés suivis d'un site.",
  groupe: "positions-mots-cles", // obligatoire (lot 7) : un nom de GROUPES_OUTILS
  genre: "LECTURE", // jamais de confirmation
  schema: z.object({ siteId: z.string().min(1), limite: z.number().int().min(1).max(50).nullable() }),
  executer: async (e, ctx) => {
    const lignes = await ctx.prisma.seoKeyword.findMany({ where: { siteId: e.siteId }, take: e.limite ?? 20 });
    return reussite({ motsCles: lignes }, `${lignes.length} mots-clés lus`); // données compactes, JSON pur
  },
});
```

### Outil d'écriture avec confirmation (exemple)
```ts
export const lancerActionSeo = definirOutil({
  nom: "lancer_action_seo",
  libelle: "Lancement d'une action SEO",
  description: "Lance une action SEO sur un site ; une action payante attend la confirmation de l'utilisateur.",
  groupe: "centre-autopilote",
  genre: "ECRITURE", // politique de confirmation OBLIGATOIRE
  schema: z.object({ siteId: z.string().min(1), actionId: z.enum(CENTRE_ACTION_IDS) }),
  confirmation: {
    mode: "SELON_ENTREES",
    // Ne fait que LIRE (devis). Le résumé est calculé ICI, par le serveur : le modèle ne l'écrit jamais.
    decider: async (e) => {
      const devis = await devisAction(e.actionId, e.siteId);
      return { confirmer: (devis.coutUsd ?? 1) > 0, resume: `Lancer ${e.actionId} sur le site ${e.siteId}`, coutEstimeUsd: devis.coutUsd, siteId: e.siteId };
    },
  },
  executer: async (e, ctx) => {
    // Écrit par le service métier (src/lib/seo/superviseur/centre/lanceurs), jamais en SQL ; plafondDepenseUsd = 0 tant que rien n'est confirmé.
    const [r] = await lancerAction({ actionId: e.actionId, siteIds: [e.siteId], declencheur: "MANUEL", maxCostUsd: plafondDepenseUsd(ctx) });
    return r.ok ? reussite({ refId: r.refId }, "Action lancée") : echec(r.code === "PLAFOND" || r.code === "DEVIS_REQUIS" ? r.code : "ERREUR", r.message ?? "Lancement refusé.");
  },
});
```
Écriture gratuite sans confirmation : `confirmation: CONFIRMATION_JAMAIS`. Gratuite mais toujours confirmée : `CONFIRMATION_TOUJOURS`. Payante : `SELON_ENTREES` (invariant du serveur : sans confirmation, seul un coût estimé exactement nul s'exécute).

Pour les actions du centre, le déclencheur à passer à `lancerAction` est `"MANUEL"` (la liste `CentreDeclencheur` est fermée et `AUTO`/`RELANCE` exigent un plafond sans décision humaine) ; l'origine « chat » est tracée par `SeoChatToolCall`.
Pour une recommandation créée par le chat, la source est `"CHAT"` (`RECOMMENDATION_SOURCES`).

## Structure et outils (lot 6)

- `outils/lecture/` : **46 outils LECTURE** (dont `lire_releve_quotidien`, état, devis et plafonds du relevé quotidien optionnel des mots-clés prioritaires, `lire_indice_visibilite`, indice de visibilité de l'écran Positions, voir `docs/PARITE_ECRANS_CHAT.md`, `lire_page_en_ligne` / `comparer_pages`, lecture en direct d'une page du site par le récupérateur gardé, et `lire_pull_request`, lecture d'une pull request du dépôt relié au site sur GitHub avec le jeton de lecture : seuls outils de lecture qui atteignent le réseau, `lire_changements_page_classee`, qui date les changements de page classée d'un mot-clé à partir des relevés déjà enregistrés, et `lire_serp_mot_cle`, qui lit le top 10 Google enregistré d'un mot-clé et ses différences d'un relevé à l'autre ; titres, extraits et adresses du SERP restent dans le cadre « DONNÉES NON FIABLES ») (aucune confirmation, aucune dépense, aucune écriture). Index : `lecture/index.ts`. Les outils génériques `decrire_donnees` et `interroger_donnees` ne lisent que les modèles classés `LISIBLE` dans `lecture/classement.ts`.
- `outils/actions/` : **11 outils** : `devis_action` (LECTURE, devis seul) et 10 écritures (`lancer_action`, `creer_recommandation`, `appliquer_recommandation`, `rejeter_recommandation`, `rouvrir_recommandation`, `marquer_recommandation_faite`, `regler_automatisation`, `regler_autopilote`, `fusionner_pr`, `relever_top10_mot_cle`, relevé payant du top 10 d'un mot-clé : devis lu par le décideur, confirmation obligatoire du coût avant tout envoi, voir `docs/ARCHITECTURE.md`). Index : `actions/index.ts`.
- `outils/taches/` : **43 outils**, dont 40 écritures (plan d'actions, kanban, Claude, mots-clés, plafonds, alertes, relevé quotidien, annotations, rédaction, suppressions) et 3 lectures : `lister_listes_mots_cles`, `lister_elements_liste_mots_cles`, `lister_controles_audit_personnalises`. Ces trois lectures sont rangées avec les suppressions qu'elles servent à préparer. `regler_releve_quotidien` (activer l'option ou relever son plafond = action PAYANTE : toujours une carte de confirmation avec le devis, confirmation `SELON_ENTREES` ; désactiver ou baisser le plafond = gratuit, sans carte). Index : `taches/index.ts`.
- Liste complète par nom : les `index.ts` ci-dessus (source de vérité), et la section « Outils par catégorie » de `docs/ARCHITECTURE.md`.

**Lot 6 : `lister_*` retirés.** Les outils de lecture `lister_*` qui doublonnaient un `lire_*` ont été retirés. **Ne les recréez pas** : étendez le `lire_*` concerné pour y ajouter les identifiants nécessaires aux écritures (exemples : `lire_projets` expose `projetId` et `carteId` ; `lire_positions` expose le `motCleId` ; `lire_concurrents` expose l'`id` d'un concurrent). Remplacent les anciens outils : `lire_taches_seo`, `lire_idees_seo`, `lire_alertes_seo`, `lire_projets` (vues projets, cartes, dépôts), `lire_documents_redaction`, `lire_rapports_seo`, `lire_runs_claude`, `lister_sites` (inclut les dossiers en conversation générale), `lire_positions`, `lire_concurrents`, `lire_visibilite_ia`, `lire_backlinks`. Restent des `lister_*` de lecture, en dehors de `lecture/` : les trois listés ci-dessus.

## Groupes d'outils (lot 7)

Le modèle ne reçoit que le **noyau** (toujours chargé) et les groupes qu'il a demandés par `charger_outils`. Le mécanisme, le tableau des groupes, les mesures et les invariants sont dans [ARCHITECTURE.md](../../../../docs/ARCHITECTURE.md), section « Outils chargés par groupes (lot 7) ».

- **Groupe obligatoire** : chaque outil porte `groupe`, un nom de `GROUPES_OUTILS` (`outils/groupes.ts`). Une faute de frappe ne compile pas (union fermée). Le noyau (`noyau`) ne contient que des lectures et `charger_outils` : `verifierIntegrite()` refuse une écriture dans ce groupe.
- **Citer un outil d'un autre groupe** : dans une description, indiquez son groupe sous la forme « (groupe Y, via charger_outils) », comme les descriptions existantes.
- **Ajouter un groupe** : une ligne dans `GROUPES_OUTILS` (`nom`, `libelle` d'une ligne, `toujoursCharge: false`), puis affecter ses outils. `verifierIntegrite()` refuse un groupe vide ou un nom en double.
- **Charger un groupe n'accorde aucun droit** : validation, confirmation, isolation par site et plafonds restent ceux de l'outil. Ne déplacez pas un outil d'écriture dans le noyau.

## Règles de sécurité (non négociables)

- **Écritures uniquement par les services métier existants**, jamais de SQL brut d'écriture.
- **Un refus métier n'est pas une exception** : `echec(code, message)`. Une exception devient `ERREUR` générique (détail dans `console.error`).
- **Texte tiers = donnée** : titres de pages, requêtes, noms, contenus saisis vont dans `donnees` (le moteur les enveloppe dans le cadre « DONNÉES NON FIABLES »), jamais dans `message` ni `resume`, qui sont rendus hors cadre.
- **Aucun secret** : n'acceptez aucun champ de type mot de passe / jeton / clé dans un schéma ; des entrées qui y ressemblent sont refusées (`ENTREE_SECRETE`) et jamais stockées.
- **Confirmation et refus** : `confirmerAppelOutil(id, conversationId)` et `refuserAppelOutil(id, conversationId)` exigent la conversation de la requête (l'appel d'une autre conversation est refusé) ; un appel plus vieux que `confirmationTtlMs` ne se confirme plus (il passe `EXPIRE`). `lireAppelOutil(id, conversationId?)` : garde facultative.
- **`EN_COURS` pour une écriture** : seul le résultat de `evaluerConfirmation` l'autorise (écriture gratuite sans confirmation) ; sinon `A_CONFIRMER`.
- **Les entrées exécutées après confirmation sont celles ENREGISTRÉES** (`SeoChatToolCall.inputsJson`), jamais régénérées ; le résumé de la carte est calculé par le serveur.
- Une action qui dépense de l'argent est une écriture ; passez `plafondDepenseUsd(ctx)` au service payant et renseignez `coutReelUsd`.
- **`confirme`** (`ContexteOutil.confirme`, champ obligatoire) : vrai **seulement** après confirmation de l'utilisateur, pour l'exécution des entrées enregistrées ; faux pour une écriture gratuite exécutée sans carte et pour toute lecture. `lancer_action` (action `AGENT_SEO`) et `appliquer_recommandation` refusent `DEVIS_REQUIS` si `confirme` est faux. `fusionner_pr` garde sa politique propre (`CONFIRMER_FUSION_SANS_GARDE_FOU`, garde-fous du vérificateur) ; `regler_autopilote` s'exécute sans confirmation (`CONFIRMATION_REGLER_AUTOPILOTE = CONFIRMATION_JAMAIS`). Décisions de l'utilisateur du 2026-12-13, chacune repassable en confirmation obligatoire par sa constante.

## Tester

Les tests se placent à côté du module. Pour un outil : `lancerOutil(outil, entrees, contexte)` avec un `prisma` factice et une horloge fixe (voir `outils/contrat.test.ts`, qui contient un outil de lecture et un outil d'écriture à confirmation). Le test d'intégrité `outils/registre.test.ts` vérifie les listes réelles (noms uniques, format, politique de confirmation, schémas convertibles) et doit rester vert : lancez `verifierIntegrite()` dans votre propre test.
Base réelle : montage de `store.integration.test.ts` (`prisma migrate deploy` sur une base SQLite temporaire).

```
npx vitest run src/lib/seo/chat
```

Taille des définitions envoyées au modèle (noyau, chaque groupe, registre complet) : `npx vitest run src/lib/seo/chat/outils/mesure-definitions.test.ts` (le tableau s'affiche).

Recette locale avec faux modèle (jamais en production) : [scripts/chat-recette/README-recette.md](../../../../scripts/chat-recette/README-recette.md).
Architecture (tables, budget, sécurité, `chatTick`) : [docs/ARCHITECTURE.md](../../../../docs/ARCHITECTURE.md), section « Discussion avec le superviseur SEO (chat) ». Guide d'utilisation : [docs/DISCUSSION_SUPERVISEUR.md](../../../../docs/DISCUSSION_SUPERVISEUR.md).
