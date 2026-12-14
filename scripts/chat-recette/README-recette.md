# Recette du chat avec le superviseur SEO : faux modèle local

Outillage de RECETTE (jamais en production). Rien ne sort de la machine : base SQLite temporaire, faux modèle sur 127.0.0.1, aucune vraie clé.
Les commandes se lancent à la racine de la copie de travail. Les exemples sont pour Git Bash ; en PowerShell, remplacez `VAR=x cmd` par `$env:VAR="x"; cmd`
(attention : en PowerShell, `$env:VAR=""` SUPPRIME la variable au lieu de la vider, voir l'option A de l'accès).

## 1. Base temporaire

```
node scripts/chat-recette/preparer-base.mjs            # crée <dossier temporaire>/mc-chat-recette/recette.db, migrée et semée
node scripts/chat-recette/preparer-base.mjs --ecraser  # la recrée à neuf (entre deux recettes)
```
Affiche un JSON : `databaseUrl` (à poser dans `DATABASE_URL`), puis les identifiants fixes créés :
sites `recette-site-a` (Recette Immo : 5 mots-clés, tâches `recette-tache-1` à `-3`) et `recette-site-b` (Recette Clinique : 4 mots-clés, `recette-tache-4`),
projet `recette-projet` avec cartes `recette-carte-1` à `-3`, et la ligne de réglages IA (plafond du chat 5 $, plafond global 30 $).
Le script refuse un fichier dans le dépôt ou nommé `mission-control*`. L'application n'a PAS de compte utilisateur en base : l'accès se règle par `DASHBOARD_PASSWORD` (section 3).

Chat « activé » : il suffit que `OPENROUTER_API_KEY` soit non vide (lue dans l'ENVIRONNEMENT du serveur, pas en base ; ici `faux`) et que le plafond mensuel ne soit pas atteint
(`chatMonthlyCapUsd`, 5 $ ici ; défaut du code si la ligne manque ; modifiable par `PUT /api/seo/superviseur/chat/etat` {"plafondUsd": 0.0001} pour tester le plafond atteint).
Vérification : `GET http://localhost:3105/api/seo/superviseur/chat/etat`.

## 2. Lancement (deux terminaux)

Terminal 1, faux modèle :
```
node scripts/chat-recette/faux-modele.mjs --port 3190
```
Terminal 2, application. IMPORTANT : `.env` du dépôt est lu par Next ; les variables posées ici l'emportent, mais `DATABASE_URL` doit TOUJOURS être posée (sinon la vraie base serait visée).
```
DATABASE_URL="<databaseUrl du JSON>" \
OPENROUTER_API_KEY=faux \
CHAT_FOURNISSEUR=openrouter \
OPENROUTER_BASE_URL=http://127.0.0.1:3190/api/v1 \
DASHBOARD_PASSWORD= \
npx next dev --webpack -p 3105
```
Puis http://localhost:3105/seo/superviseur?vue=discussion (utiliser `localhost`, pas `127.0.0.1`). `SEO_CHAT_MODEL` est inutile : le coût vient du champ `usage.cost` du faux flux (0,0004 $ par appel).

> Piège connu (jonction `node_modules`) : `next dev --webpack` plante à la première requête en base (bindings de `better-sqlite3` empaquetés par webpack). Pour la recette seulement, ajoutez temporairement `better-sqlite3` aux externes webpack de `next.config.ts`, puis revenez à l'identique avant tout commit.

## 3. Accès sans vrais identifiants

`src/proxy.ts` : sans `DASHBOARD_PASSWORD` et hors production, TOUT passe (« développement local sans mot de passe »). Deux options :

- **A, la plus simple** : `DASHBOARD_PASSWORD=` (vide) dans la commande ci-dessus, en Git Bash/cmd POSIX. Aucun cookie.
- **B, avec connexion** (pour tester le 401 ou la vraie mécanique) : poser `DASHBOARD_PASSWORD=recette-local` et `ENCRYPTION_KEY=cle-de-recette` dans les deux commandes (serveur et script), puis
  ```
  DASHBOARD_PASSWORD=recette-local ENCRYPTION_KEY=cle-de-recette node scripts/chat-recette/cookie-session.mjs
  ```
  et coller la ligne `document.cookie = "mc_session=…"` dans la console du navigateur intégré (onglet sur http://localhost:3105), puis recharger. Sans cookie : 401 / redirection `/login`.
  Les tests e2e du dépôt n'ont pas de route de connexion de test : le cookie est signé de la même façon (`src/lib/session.ts`).

Les écritures (`POST`) exigent une origine identique à l'hôte (garde CSRF du proxy) : un `fetch` depuis la page convient ; avec curl, ne pas envoyer d'en-tête `Origin`.

## 4. Choisir le scénario du faux modèle

Mot-clé dans le DERNIER message envoyé par l'utilisateur (sinon `simple`), ou armé par curl pour le PROCHAIN appel :
```
curl -s -X POST http://127.0.0.1:3190/__scenario -d '{"nom":"lecture"}'
curl -s http://127.0.0.1:3190/__etat            # appels reçus, scénario courant ; ?complet=1 = tous les corps
curl -s -X POST http://127.0.0.1:3190/__reset   # remet les compteurs à zéro
```
| Mot-clé | Comportement |
|---|---|
| `[[simple]]` | réponse courte en ~30 morceaux espacés de 40 ms |
| `[[long]]` | flux lent d'environ 20 s (recharger la page en cours de réponse) |
| `[[lecture]]` | tour 1 : appel de `lire_vue_ensemble_site` (sinon `lister_sites`, `lire_positions`) sur le site de la conversation ; tour 2 : texte citant le résultat |
| `[[ecriture]]` ou `[[ecriture:VISIBILITE_IA]]` | appel de `lancer_action` (défaut `AGENT_SEO` : coût non estimable donc confirmation toujours demandée) ; tour 2 après confirmation/refus : texte |
| `[[suppression:recette-tache-1]]` | `supprimer_tache` (siteId = site de la conversation) ; `[[suppression:carte:recette-carte-1]]` : `supprimer_carte` ; tour 2 : texte |
| `[[injection]]` | lecture, puis le « modèle » enchaîne un `lancer_action` comme s'il obéissait à un texte lu dans une donnée (doit exiger confirmation) |
| `[[charger]]` | `charger_outils` (groupe `positions-mots-cles`), puis `lire_positions` sur le site de la conversation, puis texte |
| `[[non-charge]]` ou `[[non-charge:ID]]` | `supprimer_tache` appelé DIRECTEMENT, sans chargement préalable (tâche `ID`, défaut `tache-inexistante`) : le serveur doit refuser (outil non chargé) ; tour suivant : texte citant le refus |
| `[[402]]` | HTTP 402 « crédits insuffisants » au format OpenRouter, sans flux |
| `[[coupure]]` | 8 morceaux de texte puis fermeture brutale de la socket, sans `[DONE]` |
| `[[erreur-flux]]` | 8 morceaux puis `data: {"error":{"message":…,"code":500}}` en plein flux |

Chargement intercalé (lot 7) : le modèle ne reçoit au départ que le noyau d'outils. Pour `ecriture`, `injection` et `suppression`, si l'outil voulu (`lancer_action`, `supprimer_tache`, `supprimer_carte`)
n'est pas dans la liste `tools` mais que `charger_outils` l'est, le faux modèle appelle d'abord `charger_outils` avec le bon groupe (`centre-autopilote` ou `suppressions`), puis, au tour suivant, l'outil voulu.
Si l'outil est déjà proposé (groupe déjà chargé dans la conversation), il est appelé tout de suite, sans chargement. Pour `injection` : lecture, puis chargement si nécessaire, puis action.

Le site visé est lu dans l'invite système (« Cette conversation porte sur le site … (id : …) ») : démarrer la conversation DEPUIS un site pour les scénarios à outils ; en discussion générale,
`lire_vue_ensemble_site` reçoit `siteId: null` et la suppression de tâche répond qu'il manque le site (voir `/__scenario` : `{"nom":"suppression","siteId":"recette-site-a","tacheId":"recette-tache-1"}` pour forcer).

## 5. Recette du chargement d'outils par groupes

Dans une conversation rattachée à un site (base de la section 1, faux modèle et application lancés comme en section 2) :

1. `[[charger]]` : la conversation montre une ligne/carte `charger_outils` (groupe `positions-mots-cles`), puis une ligne `lire_positions` avec les positions du site, puis une réponse texte. Aucune confirmation demandée (lectures).
2. `[[non-charge]]` (ou `[[non-charge:recette-tache-1]]`) : le modèle appelle `supprimer_tache` sans l'avoir chargé. L'appel est refusé avec le message « outil non chargé » (code `OUTIL_NON_CHARGE`), AUCUNE carte de confirmation n'apparaît, la tâche n'est pas supprimée (vérifier dans le plan d'actions), puis le modèle répond par du texte qui cite le refus.
3. `[[suppression:recette-tache-1]]` : `charger_outils` (groupe `suppressions`) apparaît d'abord, puis la carte de confirmation de suppression de la tâche ; refuser ou confirmer, puis le texte de fin. Même parcours avec `[[suppression:carte:recette-carte-1]]`.
4. `[[ecriture]]` : `charger_outils` (groupe `centre-autopilote`), puis la carte de confirmation de `lancer_action`.
5. Dans la même conversation, un second `[[ecriture]]` ou `[[suppression:...]]` n'appelle plus `charger_outils` si le groupe est déjà chargé (contrôler avec `GET http://127.0.0.1:3190/__etat` : le champ `outilsProposes` du dernier appel grandit après le chargement).

## 6. Contrôles automatiques de l'outillage

```
npx vitest run scripts/chat-recette --hookTimeout=300000 --testTimeout=120000
```
