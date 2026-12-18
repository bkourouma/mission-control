# Réception durable des formulaires par N8N et Mission Control

Deux workflows dédiés et quatre branches authentifiées : CliniquePro PROD/RECETTE et ImmoTopia PROD/RECETTE. Destination unique : la boîte de réception Mission Control, sans notification externe ni qualification automatique.

## Contrat et séparation des modes

Chaque branche utilise deux clés indépendantes : site → Webhook N8N et HTTP Request N8N → Mission Control. Les huit clés sont des valeurs aléatoires de 256 bits, conservées côté serveur. Les deux clés de recette navigateur sont distinctes. L'authentification des deux hops est `Authorization: Bearer <clé>` ; aucune clé n'est une variable `NEXT_PUBLIC_*`.

Les deux workflows ont chacun deux Webhook POST sur des chemins privés distincts sous `/webhook/`, avec Header Auth natif. Les branches de recette utilisent la même infrastructure publiée, **pas** `/webhook-test/`. Un champ public `isTest` est refusé ; c'est le bearer Mission Control de chaque branche qui détermine le mode. Les clés MC de recette expirent après quatre heures et doivent être révoquées après validation.

Enveloppe transmise, strictement limitée à six propriétés :

```json
{
  "version": 1,
  "submissionId": "UUID conservé lors des tentatives",
  "submittedAt": "date ISO",
  "source": "site-vitrine-cliniquepro ou site-vitrine",
  "locale": "fr ou en",
  "lead": { "champs": "chaînes validées de 1 à 200 caractères" }
}
```

Clinique exige `structure`, `volume`, `need`, `role`, `name`, `company`, `email`, `phone`. Immo exige les mêmes champs sans `need`. Aucun champ piège ni champ supplémentaire n'est transmis à la réception.

Chaque branche transmet vers une URL MC **fixe** : `/api/ingest/site-forms/site-form-clinique-v1` ou `/api/ingest/site-forms/site-form-immotopia-v1`. Aucun visiteur ne fournit une URL de destination. Les redirections HTTP sont refusées. Le nœud HTTP a un timeout de 4 secondes et au maximum 3 tentatives séparées d'une seconde ; le workflow est borné à 40 secondes.

Le workflow ne répond positivement qu'après un HTTP 200/201 MC avec les huit propriétés d'ACK exactes : `version:1`, `accepted:true`, `sourceId` fixe, `submissionId` identique, `receiptId` non vide, `receivedAt` valide, `duplicate` booléen, `isTest` identique au mode de la branche. Un 2xx vide ou une réponse d'un autre site/mode ne constitue jamais une réception. Le reçu MC est retourné par Respond to Webhook ; erreurs de contrat → 400 et réception/ACK indisponible → 502. Le site garde les données et l'UUID en cas d'échec.

La déduplication durable et le conflit de contenu sous un même UUID sont assurés par Mission Control. Les tentatives N8N et les retries site rejouent le même UUID, sans créer plusieurs demandes ni mesures. Les champs `x-mc-n8n-workflow` et `x-mc-n8n-execution` sont générés par N8N et consignés dans l'audit durable MC.

## Confidentialité et provenance

Ces workflows ne sauvegardent ni exécutions réussies/échouées, ni exécutions manuelles, ni progression des nœuds. Le payload prospect reste transitoire dans N8N ; la réception autorisée est stockée dans MC, avec ses contrôles d'accès et sa rétention. Dans ce mode N8N supprime aussi l'exécution terminale : la preuve durable du passage est sa provenance dans le reçu/audit MC, associée au workflow publié et à sa version. Aucun historique N8N durable de payload n'est revendiqué.

Les modèles JSON versionnés contiennent des chemins placeholders et des références de credentials, jamais les tokens ni les chemins privés déployés. Les copies réelles s'exportent via la CLI dans un dossier privé ; ne pas les ajouter au dépôt sans remplacer les chemins privés et vérifier l'absence de valeurs sensibles.

## Provisionnement

Version testée : N8N **2.23.2**, avec Webhook 2.1, HTTP Request 4.4, IF 2.3 et Respond to Webhook 1.5. Le projet propriétaire existant est `gemo55BhUYCY5Mkg`. L'installateur utilise la CLI supportée, pas de mutation SQLite manuelle.

1. Revalider versions, espace disque et santé ; sauvegarder SQLite de manière cohérente, le fichier de configuration nécessaire au déchiffrement et les quatre workflows existants avant toute modification.
2. Transmettre `provision-ledger.mjs` sur stdin au conteneur MC, avec le SHA réellement déployé comme argument. Le script exige que `GIT_COMMIT_SHA` corresponde. Il crée atomiquement `/app/data/form-reception-private/credentials.json`, mode 0600 dans un dossier 0700. Une relance conserve toutes les clés et les URLs existantes ; un conflit de périmètre est refusé. Le verrou évite deux allocations concurrentes.
3. Le bootstrap MC crée les deux sources et leurs hashes depuis ce ledger. La production reste désactivée pendant les recettes ; les clés de recette ont une échéance de quatre heures. Aucun contact qualifié ni événement SEO ne doit provenir de ce bootstrap.
4. Sur le VPS, avec `install.py` et `workflow.py` dans le même dossier :

   ```sh
   python3 install.py --stage
   ```

   L'installateur lit le ledger via Docker en mémoire, importe seulement les credentials manquants, vérifie leur valeur par export CLI privé éphémère, puis importe seulement les nouveaux workflows. Les fichiers d'import/déchiffrement sont 0600 et retirés après lecture. Les références projet sont vérifiées. Les quatre autres workflows doivent garder strictement leurs états, versions et contenus. Une seconde exécution doit annoncer zéro import et huit clés/projets vérifiés.

5. Après livraison de l'API MC et validation des clés/sources, publier uniquement les deux workflows :

   ```sh
   python3 install.py --publish
   ```

   La CLI installée en **2.23.2** ne recharge pas le processus web : sa commande indique explicitement de redémarrer N8N. La documentation actuelle décrit un service de publication plus récent ; ne pas supposer qu'il existe dans cette image. Vérifier les exécutions en cours, attendre leur fin et redémarrer gracieusement **le seul conteneur N8N existant**, sans pull ni changement des autres services. Vérifier ensuite les états/empreintes des quatre workflows précédents, l'enregistrement des quatre nouveaux webhooks et leur refus sans clé (**403 natif observé** avec cette version). Une santé HTTP positive ou une publication en base ne prouve pas encore l'enregistrement des webhooks ni une réception.
6. Configurer les deux sites depuis le ledger privé, préserver leurs autres paramètres et redémarrer seulement les services web avec les images GitHub attestées. Exécuter les parcours UI de recette contrôlés, vérifier les demandes test dans MC et leurs reçus corrélés ; comparer métriques réelles/CRM/notifications avant/après.
7. Après les recettes, activer les hashes de production et révoquer les clés MC de recette ; confirmer que les anciennes clés ne créent plus de demande. Les dossiers/exports privés restent 0700/0600.

Ne jamais placer des valeurs de clés dans une ligne de commande, un export Git ou une capture. Ne pas lancer un POST de prospect réel pour une vérification technique. Les injections de panne se testent isolément, sans désactiver volontairement le service en production.

## Idempotence et retour arrière

Les IDs des workflows sont fixes : `mcFormCliniqueV1` et `mcFormImmotopiaV1`. Chaque credential est lié à un site, un mode et un hop. Une clé existante différente du ledger est un conflit et n'est pas écrasée. Une définition modifiée ou publiée inattendue bloque la publication. `--update-unpublished` ne sert qu'à mettre à jour une définition explicitement révisée de ces workflows, encore non publiés ; aucune mise à jour active automatique.

En retour arrière, désactiver les deux sources MC ou dépublier seulement les deux workflows dédiés avec `n8n unpublish:workflow --id=<ID>`, puis restaurer uniquement les variables de ces formulaires depuis les sauvegardes privées si nécessaire. Ne pas restaurer toute la base N8N pour supprimer deux intégrations : cela effacerait potentiellement des changements utilisateur concurrents. Les anciennes images, volumes et quatre workflows existants sont préservés. La suppression des demandes déjà reçues n'est pas nécessaire au retour arrière.

## Changement de domaine d'un site

La réception refuse toute demande (HTTP 503) dès que le domaine de la source diffère de celui du site dans Mission Control. Aucun écran ne modifie le domaine d'une source : changez le domaine d'un site qui reçoit des formulaires avec `scripts/seo/changer-domaine-site.ts`, qui écrit les deux dans la même transaction. Notice : `docs/seo/CHANGEMENT-DOMAINE-SITE.md`.

Le workflow N8N, ses clés et ses URLs ne contiennent pas le domaine du site : ils n'ont pas à changer.

Les constantes de `provision-ledger.mjs`, `bootstrap-mission-control.mjs` et `workflow.py`, ainsi que le registre privé `credentials.json`, gardent le domaine du jour de l'activation. Après un changement de domaine, relancer le bootstrap s'arrête sur `SITE_SCOPE_CHANGED` sans rien modifier : c'est le comportement attendu. Pour le relancer un jour, alignez d'abord sur le nouveau domaine les trois constantes **et** le champ `domain` de la source dans le registre privé ; l'un sans l'autre s'arrête sur `LEDGER_SOURCE_CONFLICT`.

CliniquePro est passé de `cliniquepro-web.allianceconsultants.net` à `cliniquepro.cloud` le 18 décembre 2026.

## Validation reproductible

```sh
python -m unittest discover -s deploy/n8n/site-forms -p test_workflow.py
python deploy/n8n/site-forms/workflow.py
```

Les tests évaluent les expressions réellement utilisées : contrats des deux sites, refus des champs/modes publics, ACK corrélé, doublon, mauvais site/UUID/mode/statut et contraintes de branche/destination/retry. La preuve E2E de production reste distincte de ces tests isolés.

Documentation officielle : [CLI et publication](https://docs.n8n.io/hosting/cli-commands/), [Webhook](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/), [HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/), [Respond to Webhook](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.respondtowebhook/), [paramètres de conservation](https://docs.n8n.io/workflows/settings/).
