# Recette navigateur du centre de pilotage du superviseur (30/11/2026)

Branche `orch/2026-11-30-superviseur-pilotage-lot-d`. Première recette réelle dans un navigateur (Chromium, Playwright-core pilotant un `next dev`).
Captures : `docs/superviseur/recette-centre-2026-11-30/`.

## Conditions de la recette

- Base SQLite isolée (`e2e-centre.db` dans la copie de travail, jamais celle de `.env`), `prisma migrate deploy`, `npm run db:seed`, 3 sites SEO créés par l'API
  (Alpha Immo, Beta Clinique, Gamma École).
- Un seul serveur `next dev` sur le port 3107, arrêté à la fin. `MC_SEO_CENTRE_AUTO_ENABLED=false`, `MC_SEO_SUPERVISOR_ENABLED=false`.
- Aucune clé de fournisseur (DataForSEO, OpenRouter, Serper, Anthropic, PageSpeed, GitHub, Google…) et sorties HTTP bloquées par un mandataire mort
  (`127.0.0.1:9`) : aucune dépense possible. Aucune valeur de `.env` n'apparaît ici.
- Connexion : le serveur de dev tourne sans `DASHBOARD_PASSWORD` (mode « développement local sans mot de passe » de `src/proxy.ts`, comme la suite e2e du dépôt
  principal). Le parcours mot de passe + 2FA n'a donc PAS été rejoué ici (il l'est par `e2e-auth/60-connexion-2fa.spec.ts`).

## Ce qui marche (scénario, résultat, capture)

| Scénario | Résultat | Capture |
| --- | --- | --- |
| Les 4 onglets s'affichent (`?vue=` pilotage, recommandations, automatisations, journal) | OK, aucune erreur console ni réponse 5xx | `01-onglet-*.png` |
| Pilotage : info-bulle au survol d'une cellule indisponible | OK, raison affichée (« DataForSEO n'est pas configuré sur le serveur ») | `02` |
| Menu de cellule au clavier (Entrée, flèche bas, Échap) | OK, le focus revient sur la cellule | `03` |
| Menu d'une cellule indisponible | « Lancer » désactivé avec la raison | `04` |
| Filtre texte, « Seulement les problèmes », aucun résultat, « Effacer les filtres » | OK | `05`, `06`, `07` |
| Sélection de sites et barre de lancement en lot | OK | `08` |
| Vue étroite 375 px (cartes par site, menu de cellule) | OK, aucun défilement horizontal de la page (après correction ci-dessous) | `09`, `10`, `40-*`, `41`, `42` |
| Action gratuite « Actualiser les idées » (synchrone) | OK immédiat, cellule « À jour », ligne « Réussie » au Journal | `12` |
| « Passage du superviseur » (travail de fond) : EN_COURS puis OK | OK : la grille interroge toute seule et passe à « À jour » en ~3 s, la ligne du Journal passe à « Réussie » | `16`, `17` |
| Action gratuite refusée par le service (originalité sans page publiée) | Message clair, ligne « Échec » au Journal | `14`, `24` |
| Action payante sur site indisponible (sans clé) | Aucun appel de lancement, info « 1 site ignoré (1 indisponible) » | `13` (voir note) |
| Dialogue de devis d'une action payante (sans clé) | Affiche « Indisponible » avec la raison du serveur, total 0,00 $, bouton « Lancer sur 0 site » désactivé, aucun lancement envoyé | `13` |
| Automatisations : désactiver puis réactiver une gratuite | OK, persiste après rechargement | `30` |
| Payante : activation refusée sans plafond, plafond 0 ou « abc » refusé, activation après plafond 2,50 | OK | `31`, `32` |
| Exception par site (Beta · Audit technique) | Création, enregistrement, persistance | `33` |
| « Retour au défaut » d'une exception et d'une règle globale | Confirmation à deux temps, toast, la règle disparaît ou revient au défaut | `34`, `35` |
| Journal : filtres site, action, statut, déclencheur, réinitialisation | OK | `20` à `23` |
| Journal : relance d'un échec | Nouvelle ligne « Relance », tentative 2 | `24` |

Note sur le devis : sans clé, toutes les cellules payantes sont « Indisponible » et leur menu « Lancer » est désactivé, donc le dialogue de devis ne s'ouvre pas
naturellement. Pour contrôler le dialogue, la réponse de `/etat` a été modifiée dans le navigateur seulement (cellule présentée comme lançable) ; le devis,
lui, vient bien du serveur réel.

## Défauts trouvés et corrigés

1. **Journal jamais mis à jour pour les travaux de fond** : une ligne « Passage du superviseur » restait « En cours » dans le Journal alors que la grille
   affichait « À jour ». La synchronisation du journal ne se faisait qu'au passage du worker d'automatisation (toutes les 5 min, et jamais quand l'automatisation
   est coupée). `GET /api/seo/superviseur/centre/journal` aligne maintenant les lignes en file ou en cours sur l'état réel avant de répondre
   (`src/app/api/seo/superviseur/centre/journal/route.ts`, test `route.test.ts`).
2. **Défilement horizontal de la page à 375 px sur le Journal** (largeur 816 px) : le libellé masqué de la colonne « Actions » sortait du conteneur à défilement.
   Conteneurs du Journal et de la grille du Pilotage passés en `relative` (`journal-screen.tsx`, `pilotage-grille.tsx`).
3. **Aucun `h1` sur Pilotage, Automatisations et Journal** (la spec e2e 40 en attend un seul, « Superviseur SEO ») : un `h1` masqué est ajouté hors vue
   Recommandations (`centre-tabs.tsx`).
4. **Les 7 interrupteurs d'automatisation portaient tous le nom accessible « Automatisation »** (le libellé l'emportait sur `aria-label`) : le libellé porte maintenant
   le nom de l'action, masqué visuellement (`automatisations-regle-ligne.tsx`).
5. **Texte trompeur du dialogue de devis** (« aucun coût facturé n'est attendu… ») affiché alors qu'aucun site n'était lançable (`devis-dialog.tsx`).

## Limites et points à connaître

- Le passage du superviseur est global : tant qu'un passage est en cours, la cellule de TOUS les sites affiche « En cours » (choix de `etat.ts`, non modifié).
- Une action synchrone (idées) passe à « À jour » sans état « En cours » visible (réponse en moins d'une seconde).
- Le worker (`centreAutoTick`) n'a pas été lancé : « Prochaine exécution » des règles reste vide, aucun lancement automatique n'a été observé.
- Audit, vitesse, Search Console, positions, visibilité IA, backlinks, rapports et Agent SEO n'ont pas pu être lancés (prérequis absents, sans clé ni service externe).
- Le toast « Aucun site à lancer pour cette action. » / « 1 site ignoré (1 indisponible) » ne donne pas la raison de l'indisponibilité (visible dans l'info-bulle et le menu).
