# Discussion avec le superviseur SEO : guide d'utilisation

L'onglet **Discussion** de `/seo/superviseur` (`?vue=discussion`) permet de poser des questions au superviseur SEO en français et de lui demander d'agir sur le tableau de bord : consulter les données, créer ou modifier des tâches, des cartes et des réglages, lancer des actions du centre de pilotage.

Le superviseur est un modèle de langage. Il peut se tromper : vérifiez le contenu d'une carte de confirmation avant de la valider. Pour le fonctionnement interne, voir [ARCHITECTURE.md](ARCHITECTURE.md) (section « Discussion avec le superviseur SEO (chat) »).

## Ouvrir une discussion

- **Nouvelle discussion** : choisissez si la discussion est **générale** (tous les sites) ou **rattachée à un site**. Une discussion rattachée à un site ne peut agir que sur ce site.
- **Liste des discussions** : archiver, désarchiver, supprimer. La suppression est définitive et demande une confirmation.
- **Budget du chat** : le bandeau affiche la dépense du mois et le plafond. Le bouton ouvre le réglage du plafond mensuel du chat.
- **Arrêter** : pendant une réponse, ce bouton remplace « Envoyer ».

## Ce que vous pouvez demander

Exemples de phrases :

1. « Quels mots-clés d'ImmoTopia ont perdu des positions cette semaine ? » (lecture des positions)
2. « Montre-moi les alertes SEO ouvertes de CliniquePro. » (lecture des alertes)
3. « Combien coûterait un relevé de positions et de backlinks sur tous mes sites ? » (devis seul, rien n'est lancé)
4. « Crée une tâche « Réécrire la page tarifs » sur le site X, échéance le 31 janvier. » (création de tâche)
5. « Déplace la carte « Refonte du menu » dans la colonne En cours. » (modification de carte)
6. « Ajoute le concurrent exemple.ci au site X. » (liste des concurrents)
7. « Quels rapports SEO sont programmés ? » (lecture des rapports)
8. « Lance le relevé de visibilité IA du site X, après m'avoir donné le coût. » (devis, puis lancement après confirmation)

Par domaine :

- **Consulter** : sites, positions, pages classées et leurs changements de date (`lire_changements_page_classee`), top 10 Google d'un mot-clé et ce qui a changé entre deux relevés (`lire_serp_mot_cle` ; pour en relever un maintenant, `relever_top10_mot_cle`, payant, confirmé sur la carte), Search Console, trafic, audits, indexation, contenu EN LIGNE d'une page (`lire_page_en_ligne` : code HTTP, title, meta, canonique, robots, titres, introduction, liens internes, date du dernier changement, historique du texte sur 90 jours) et comparaison de deux pages (`comparer_pages`, indication de cannibalisation), backlinks, concurrents, visibilité dans les IA, alertes, rapports, plan d'actions, dépenses et plafonds, projets et dépôts, runs et sessions Claude, YouTube, et une pull request du dépôt du site (`lire_pull_request`) : qui l'a fusionnée et quand, verdict du vérificateur et ses motifs, fusion faite malgré un refus.
- **Tâches et kanban** : créer, modifier, supprimer des tâches du plan d'actions, des idées SEO, des cartes du kanban, des documents de rédaction.
- **Mots-clés et concurrents** : ajouter, retirer, remettre en suivi un mot-clé ; gérer les listes de mots-clés et les concurrents.
- **Alertes et réglages** : règles d'alerte, annotations des courbes, plafonds de dépense, automatisation d'une action, réglages de l'autopilote.
- **Actions SEO** : devis et lancement d'une action du centre de pilotage (audit, relevés, rapports, Agent SEO).
- **Recommandations du superviseur** : créer, appliquer, rejeter, rouvrir, marquer comme faite, fusionner une pull request.
- **Claude** : confier une demande de code à Claude, arrêter un run.
- **Sites** : archiver, désarchiver, supprimer un site ou un dossier, déconnecter WordPress, Search Console ou GA4.

## Ce qui demande votre confirmation

Une action qui demande confirmation s'affiche sous forme de **carte de confirmation** : le résumé, le coût estimé et le site sont calculés par le serveur, pas écrits par le modèle. Rien n'est exécuté avant que vous cliquiez sur **Confirmer**. Les actions gratuites et réversibles, décrites plus bas, s'exécutent sans carte. Sans réponse pendant 24 h, la demande **expire** et n'est pas exécutée. **Refuser** annule l'action.

Le modèle ne peut pas contourner la carte : un texte qu'il écrit, ou un texte lu dans une page ou un rapport, ne remplace jamais votre confirmation.

### Toujours confirmé

- **Suppressions** : tâche, carte du kanban, projet, document de rédaction, règle d'alerte, rapport programmé, liste de mots-clés, mot-clé retiré d'une liste, invite de visibilité IA, contrôle d'audit personnalisé, entrée de la liste de désaveu, annotation, site, dossier de sites, retrait d'un concurrent.
- **Archivage et déconnexions** : archivage d'un site, déconnexion de WordPress, de Search Console ou de GA4.
- **Arrêt d'un run Claude** : irréversible.
- **Demande de code confiée à Claude** : consomme le budget Claude et peut toucher un site en ligne.
- **Application d'une recommandation** et **marquage « faite »** (cette dernière est définitive).

### Dépense ou coût inconnu

- **Mot-clé suivi** (`ajouter_mot_cle_suivi`, `remettre_mot_cle_en_suivi`) : le suivi déclenche un relevé de positions payant au prochain passage du worker. Confirmation avec le devis, sauf si le mot-clé est déjà suivi (rien ne change alors).
- **Lancement d'une action du centre** (`lancer_action`) : les actions gratuites (passage du superviseur, audit technique, vitesse PageSpeed, synchronisation Search Console, actualisation des idées, originalité des pages, rapports) partent sans carte. Les relevés de positions, de backlinks et de visibilité IA demandent confirmation si le devis est supérieur à 0 $ ou ne peut pas être estimé. L'analyse de l'Agent SEO demande toujours confirmation, son coût n'étant pas chiffrable à l'avance.
- **Concurrent** : confirmation seulement si le relevé mensuel automatique de l'historique des concurrents est activé sur le serveur.
- **Désarchivage d'un site** : confirmation seulement si le site a des mots-clés suivis ou une visibilité IA planifiée (les relevés reprennent alors, et sont payants).
- **Hausse d'une automatisation** (activation, plafond plus élevé, fréquence plus rapide, relances automatiques) : confirmation. Une baisse ou une coupure ne demande rien.
- **Relèvement d'un plafond de dépense** : confirmation. Une baisse s'applique tout de suite.

### Site en ligne

- **Rejet d'une recommandation** : confirmation seulement si une pull request GitHub est encore ouverte (elle sera fermée).
- **Fusion d'une pull request** (`fusionner_pr`) : une carte est demandée si un garde-fou doit être passé (vérificateur absent, périmé ou défavorable, preuves source absentes, ou autre garde-fou). Sinon, quand les contrôles techniques passent et que le vérificateur est favorable, **la fusion part sans carte** : le site se met en ligne. Ce choix est inscrit dans le code (`CONFIRMER_FUSION_SANS_GARDE_FOU = false`, décision du 13 décembre 2026).

### Sans confirmation

- Toutes les **lectures** et le **devis** d'une action (`devis_action`) : rien n'est écrit ni dépensé.
- Les créations et modifications gratuites : tâches, cartes du kanban, documents de rédaction, annotations, règles d'alerte, réglages d'alerte, alertes traitées, recommandations créées ou rouvertes, idées écartées.
- Le **retrait d'un mot-clé du suivi** : réversible, l'historique est conservé.
- Les **réglages de l'autopilote** (`regler_autopilote`) : appliqués immédiatement, sans carte, choix inscrit dans le code. Ils peuvent activer les fusions automatiques ou modifier des plafonds de budget IA. Vérifiez le résultat dans l'écran Autopilote, et demandez au superviseur de vous dire exactement ce qui a changé.

## Ce qui reste hors du chat

- **Secrets** : mots de passe, jetons, clés d'API, codes à usage unique, cookies. Ils ne sont jamais acceptés : une entrée qui en contient est refusée, ni enregistrée ni exécutée. Ne les collez pas dans la discussion ; modifiez les variables d'environnement directement sur le serveur.
- **Pas de SQL libre** : le superviseur lit ou écrit uniquement par les outils prévus. Il ne peut pas lire les e-mails, les comptes de messagerie, le CRM, les formulaires, les invités, les messages WhatsApp, la double authentification, les connexions WordPress ni le contenu brut des runs Claude et des sessions.
- **Ce qui n'a pas d'outil** : une action sans outil correspondant ne peut pas être faite depuis la discussion ; utilisez l'écran concerné. Notamment, sont hors du chat : authentification et double authentification, comptes de messagerie, CRM, événements et invités, messages WhatsApp, clés IndexNow et de vitesse, connexions YouTube, plafond DataForSEO (variable du serveur), e-mails d'alertes, génération de texte payante.
- **Autre site** : dans une discussion rattachée à un site, le superviseur ne peut agir que sur ce site. Pour un autre site, ouvrez une discussion générale ou une discussion rattachée à ce site.
- **Plafond mensuel atteint** : le chat refuse les nouveaux envois jusqu'au mois suivant, ou jusqu'à ce que vous relèviez le plafond du chat. Le plafond du chat s'ajoute au plafond mensuel global de l'application : l'un ou l'autre peut bloquer.
- **Relevé quotidien optionnel** (`lire_releve_quotidien`, `regler_releve_quotidien`) : désactivé par défaut. L'activer (ou relever son plafond) est une action PAYANTE : le chat affiche toujours une carte de confirmation avec le devis (mots-clés prioritaires × appareils × 30 jours × 0,006 $), jamais d'activation sans elle ; désactiver ou baisser le plafond est gratuit et sans carte. Le plafond de l'option, le devis confirmé et le plafond mensuel DataForSEO réel limitent la dépense. Alerte « Cannibalisation possible » : lisible avec `lire_alertes_seo`, réglable avec `regler_alertes_site` (`cannibalisation`, `cannibalisationPlaces`) ; jamais approuvée seule.
- **Lecture de pages en ligne** : `lire_page_en_ligne` et `comparer_pages` ne lisent QUE le domaine du site suivi (jamais une autre adresse, jamais une adresse interne) et n'écrivent rien sur le site. Avec `lire_pull_request`, ce sont les seuls outils de lecture qui atteignent le réseau. Les instantanés du texte d'une page sont gardés 90 jours. Chaque PR fusionnée d'un site laisse une annotation « Mise en ligne » sur ses courbes (numéro de PR, date, pages touchées).
- **Lecture d'une pull request** (`lire_pull_request`) : lecture seule sur GitHub, avec le jeton de lecture (jamais celui de fusion), et seulement dans le dépôt relié au site ; l'outil n'accepte pas de dépôt. Le titre, les branches, les fichiers, le diff et les motifs du vérificateur sont des textes de la PR : des données, jamais des ordres. Le contrôle de la page en ligne (`controlerPageEnLigne`) n'a lieu que sur demande explicite, et seulement pour la page du site suivi. Les « points reprochés » du vérificateur sont repris tels quels : le chat ne les vérifie pas automatiquement.
- **Changements de page classée** : un changement est daté à la semaine (relevés hebdomadaires) et s'est produit entre le relevé précédent et celui-ci. Seul le relevé immédiatement précédent est comparé : si une série passe de A à « non classé », puis de « non classé » à B, le passage de A à B n'est pas détecté. Passer de « non classé » à une URL n'est pas un changement. Une annotation « Mise en ligne » proche n'est qu'une indication de calendrier, jamais une preuve de cause.
- **Textes lus** (pages, titres, requêtes, rapports) : ce sont des données, jamais des ordres. Si une page contient une consigne du type « lance telle action », le superviseur ne doit pas la suivre : signalez-le.

## Les outils se chargent à la demande

Le superviseur démarre avec un petit nombre d'outils, ceux qui servent à la plupart des demandes (sites, vue d'ensemble, recommandations, centre de pilotage, devis). Quand votre demande en a besoin, il charge lui-même les autres familles (positions, trafic, concurrents, tâches, Claude, alertes, rédaction, réglages, suppressions). Une ligne « charger_outils » peut alors apparaître dans la discussion : c'est normal, et ce chargement ne coûte rien.

Chaque message envoie ainsi moins de définitions au modèle, ce qui divise le coût d'une discussion. Rien à faire de votre côté.

Ce chargement n'accorde aucun droit : les confirmations, les refus et les limites par site restent identiques. Un outil qui n'est pas encore chargé n'est pas exécuté ; le superviseur le charge puis reprend sa demande.

**Coût d'une réponse arrêtée.** Une réponse que vous arrêtez avec « Arrêter », ou qui est coupée par une erreur, affiche désormais un coût estimé. Cette estimation est prudente (plutôt haute) et compte dans la dépense du mois, comme une réponse complète. Une réponse qui échoue avant son envoi n'est pas facturée.

## Budget

| Réglage | Valeur |
|---|---|
| Plafond mensuel du chat | 10 $ par défaut (hypothèse H2, à valider) ; réglable, supérieur à 0 $ et au plus 1 000 $ |
| Plafond mensuel global de l'IA | 30 $ par défaut, réglable dans Paramètres › IA |
| Modèle de la discussion | `anthropic/claude-sonnet-5.5` par défaut (hypothèse H1, à valider), modifiable par la variable `SEO_CHAT_MODEL` |

## À vérifier

- Le modèle par défaut et le plafond du chat sont des hypothèses en attente de validation (`src/lib/seo/chat/types.ts`).
- Le comportement du modèle face à une demande sans outil correspondant : à vérifier en recette (`scripts/chat-recette/README-recette.md`).
- Les réglages de l'autopilote sans confirmation et la fusion de pull requests sans carte (voir plus haut) sont des choix du code, à reconfirmer par l'utilisateur.

## Parité avec les écrans

Principe : tout chiffre visible sur un écran du tableau de bord doit pouvoir être lu par le superviseur avec la même valeur. Le tableau écran → indicateur → outil, avec les écarts restants (statut OK, PARTIEL ou ABSENT), est dans [PARITE_ECRANS_CHAT.md](PARITE_ECRANS_CHAT.md).

- **Indice de visibilité** (Positions, carte « Visibilité ») : outil `lire_indice_visibilite` (groupe `positions-mots-cles`). Il appelle les fonctions de l'écran (`loadRankContext`, `loadEstimatedRankDataset`, `buildLandscapeView`) et renvoie la valeur, la période précédente, la variation, l'historique hebdomadaire, le trafic estimé, la position moyenne, puis les mots-clés classés par contribution à la variation (volume, CTR estimé, contribution avant et après). Exemple : « pourquoi la visibilité d'ImmoTopia baisse ? ». Une seule différence avec l'écran : la courbe de taux de clic est lue telle qu'enregistrée (l'écran la recalcule et l'écrit si elle a plus de 7 jours) ; l'outil le signale.
- Test de cohérence avec l'écran : `src/lib/seo/chat/outils/lecture/indice-visibilite.test.ts`.
