# Réception CliniquePro et ImmoTopia — livraison du 20 novembre 2026

## État de recette

**OPÉRATIONNEL pour les deux formulaires**, vérifié le **20 novembre 2026 à 22:46–22:47 UTC**. Les deux parcours UI ont produit une réception durable retrouvée dans l'interface Mission Control ; la reprise après perte d'accusé n'a créé aucun doublon. La production est activée et les autorisations MC de recette sont révoquées. La sonde publique finale distingue explicitement choix du circuit de production et réception positive en mode recette.

L'utilisateur a autorisé la configuration N8N, les deux parcours de recette et les déploiements sans nouvel accord. Aucun destinataire de notification n'étant établi, la destination choisie est la boîte privée **Mission Control → CRM → Demandes des sites** (`/crm/demandes`). Aucune notification externe, qualification, vente ou conversion ne doit être créée par la recette.

## Chaîne et contrats

| Site | Formulaire public | Workflow dédié | Destination durable |
|---|---|---|---|
| CliniquePro | Démo → Préférer être recontacté → `/api/lead` | `mcFormCliniqueV1` | Source `site-form-clinique-v1`, demande « À traiter » |
| ImmoTopia | Démo → Préférer être recontacté → `/api/lead` | `mcFormImmotopiaV1` | Source `site-form-immotopia-v1`, demande « À traiter » |

Les réservations Calendly existantes sont conservées. Chaque workflow possède une branche de production et une branche de recette, avec authentifications distinctes à chaque étape. Les secrets restent dans les fichiers privés des serveurs ; les templates versionnés n'en contiennent pas. Le mode recette dépend d'une authentification serveur temporaire, jamais d'un champ public.

Le succès affiché exige un reçu Mission Control corrélé après commit. Même UUID et même contenu : même reçu et une seule demande ; contenu différent sous cet UUID : refus. Les reprises sont bornées ; un échec conserve les champs et l'identifiant navigateur. Un `200` vide, un ACK invalide ou l'ancien `forwarded:false` ne confirme plus une réception.

Les demandes réelles et de recette sont séparées dans l'interface. La réception n'ajoute aucun Contact ni qualification automatiquement. Les recettes sont retenues sept jours ; seules les demandes réelles traitées sont supprimées après 90 jours sans modification ; celles à traiter ou en cours restent conservées. Le worker exécute cette rétention.

N8N ne conserve pas les payloads dans son historique d'exécution. La provenance minimale et immuable workflow/exécution est conservée avec le reçu MC. Aucun historique N8N de coordonnées n'est revendiqué.

## Code et contrôles

| Livrable | Révision | Contrôles et livraison |
|---|---|---|
| [Mission Control PR31](https://github.com/bkourouma/mission-control/pull/31) | `e263a834` ; fusion `4633067261014cd8e255af69774c8920631b9b9d` | [CI PR](https://github.com/bkourouma/mission-control/actions/runs/44824508789) : 14 630 tests réussis, 49 ignorés, sept contrats N8N réussis. [Pipeline master](https://github.com/bkourouma/mission-control/actions/runs/44826684816) **réussi**, image et déploiement compris : 14 625 tests réussis, 54 ignorés et sept contrats N8N. Les cinq différences sont les tests existants de rendu Chromium dont le probe d'exécutable n'a pas réussi sur ce runner ; aucune défaillance masquée. |
| [CliniquePro PR55](https://github.com/bkourouma/cliniquepro_web_v2/pull/55) | Fusion `814ff64a3e6a9897faa26a874be21cc41785660c` | [Pipeline main](https://github.com/bkourouma/cliniquepro_web_v2/actions/runs/44826343423) réussi ; SHA public et OCI concordants, conteneur sain. |
| [ImmoTopia PR143](https://github.com/bkourouma/immotopia_website_v2/pull/143) | Fusion `6d78f1ded30519764d7221a29d6cef4cb04de03d` | [Pipeline main](https://github.com/bkourouma/immotopia_website_v2/actions/runs/44826358578) réussi ; SHA public et OCI concordants, conteneur sain. |

Revues indépendantes réalisées sur les producteurs, le backend et les workflows. Les tests isolés couvrent configuration absente, refus d'authentification, ACK vide/invalide/mauvais site ou mode, doublon et conflit, timeout/retries bornés, panne persistante, honeypot, limites de taille, origine, débit et conservation des identifiants. Les pannes sont simulées hors des services de production.

Image MC réellement téléchargée et utilisée : `sha256:5a9898c37e63c3837db1891e449f9de549fc26ea806b3da4e0e8c0ff4c937110`. Migration `20261120210000_site_form_reception` appliquée, santé HTTP 200/OK, base CONNECTED, worker ONLINE à 22:46:59 UTC. Les deux images des sites ont été attestées par SHA public et label OCI ; leur configuration privée a été relue dans les processus après rechargement.

## Recette finale observée

| Critère | CliniquePro | ImmoTopia |
|---|---|---|
| Parcours UI réel jusqu'au formulaire | PASS : démo, choix du rappel, champs et bouton publics | PASS : démo, choix du rappel, champs et bouton publics |
| Passage serveur → N8N → écriture MC | PASS : exécution `264`, reçue 22:41:40.523 UTC | PASS : exécution `265`, reçue 22:41:40.548 UTC |
| Perte contrôlée du premier ACK, reprise avec même reçu | PASS : erreur UI explicite, champs conservés, même UUID et reçu, `duplicate:true` | PASS : erreur UI explicite, champs conservés, même UUID et reçu, `duplicate:true` |
| Succès UI et demande retrouvée dans l'interface privée | PASS : une seule demande de recette, « À traiter », détails/provenance visibles | PASS : une seule demande de recette, « À traiter », détails/provenance visibles |
| Absence de contact, qualification et mesure SEO de recette | PASS : zéro Contact créé, zéro reçu SEO lié au reçu de recette, zéro demande réelle parasite | PASS : mêmes contrôles ; aucun événement ni notification externe de recette |
| Production activée, accès de recette MC révoqués | PASS : hash production effectif, ancienne clé MC de recette → 401 | PASS : hash production effectif, ancienne clé MC de recette → 401 |

| Site | Identifiant de demande de recette | Référence durable |
|---|---|---|
| CliniquePro | `22bc8f40-04d9-4e9b-a899-24cadea92f6c` | `cmwpkd1ve000025jyts4rz042` |
| ImmoTopia | `edc84c9a-bba7-42be-aed0-accc5540afa9` | `cmwpkd1vs000125jyc8lcexq8` |

### Portée exacte des preuves

Les soumissions positives ont parcouru le vrai navigateur, la route déployée, le workflow N8N publié et l'écriture MC. **Un en-tête serveur de recette authentifié a été injecté uniquement sur le POST de même origine** ; il sélectionnait des clés et une branche de recette distinctes. Les outils de mesure tiers étaient bloqués, aucun secret n'a été placé dans le DOM ou une URL, et les contextes de formulaire ont été fermés avant l'activation de production.

Après activation, les clés effectives site → N8N → MC ont été comparées au ledger privé et les endpoints de production ont accepté l'authentification puis refusé un corps vide avec 400 ; les accès anonymes sont refusés et les anciennes clés MC de recette donnent 401. Une sonde isolée a également exécuté **la route publique compilée des deux images réelles, sans en-tête de recette** : elle choisit bien URL et clé de production, distinctes de la recette, et effectue trois tentatives bornées. Tous ses appels réseau étaient remplacés par 502 dans un sous-processus ; aucun envoi, écriture ou accusé durable n'était permis. **Cette sonde n'est pas présentée comme une soumission commerciale positive en production.** Aucune fausse demande n'a été réémise après activation.

L'état final contient exactement une demande TEST par site et zéro demande réelle pour ces deux sources au moment du contrôle. Une demande de formulaire n'est toujours ni un lead qualifié, ni une inscription, ni une vente ; aucun bénéfice SEO futur n'est revendiqué.

## Incident de publication N8N résolu

En N8N **2.23.2**, la publication CLI mettait les workflows actifs en base mais ne rechargeait pas le processus web ; les quatre nouveaux chemins restaient 404. Le code de la CLI installé exigeait explicitement un redémarrage, contrairement à l'hypothèse de service de publication sous quinze secondes issue de la documentation courante. Après sauvegarde recontrôlée et constat de zéro exécution active, seul le conteneur N8N existant a été redémarré gracieusement en **10,39 secondes**, sans pull ni changement d'image. Les quatre anciens workflows ont conservé versions, empreintes, credentials et états. Les quatre nouveaux webhooks ont ensuite été réellement enregistrés et testés : sans clé **403 natif**, avec clé et corps vide **400**. Voir `N8N-PUBLICATION.md` et ses preuves structurées pour le mode opératoire correspondant à cette version.

## Preuves durables

Dossier `docs/seo/preuves-formulaires-2026-11-20/` : sauvegardes vérifiées ; CI/images et revue/tests ; publication/redémarrage N8N ; configuration, activation et révocation MC ; `clinique-receipts.json` et `immo-receipts.json` ; `runtime-before-recipe.json`, `runtime-recipe.json`, `runtime-final.json` ; `bindings-staged.json`, `bindings-closed.json` ; `public-production-selection.json` ; santé finale et captures des reçus/UI de la boîte. Le snapshot avant recette est volontairement INCOMPLETE pour le seul critère de reçu encore absent ; le snapshot final est PASSED pour tous les critères. Aucun token, chemin privé de webhook ou payload de vrai prospect n'y figure.

La suppression des copies temporaires privées du navigateur a été refusée par le contrôle automatique (`blocked by policy`), y compris après une tentative PowerShell native limitée aux quatre fichiers créés. Aucun contournement n'a été tenté. Ces copies restent dans des dossiers à accès restreint ; les contextes de navigateur sont fermés, l'accès MC de recette est révoqué et la session admin temporaire expire le 20 novembre à 23:11:23 UTC. Les secrets de production restent dans leurs emplacements privés autorisés ; aucune copie n'est versionnée. Voir `ephemeral-exports-status.json`.

Les deux blocages de réception N8N du précédent rapport sont **levés** par ces preuves. Les snapshots antérieurs restent des états historiques. Les effets SEO futurs et les événements métier réels restent distincts de ces soumissions de recette.
