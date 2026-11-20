# Publication N8N — preuve d'exploitation

Contrôle du 20 novembre 2026, 22:38–22:42 UTC. Les deux workflows dédiés sont publiés ; la réception métier de bout en bout est vérifiée séparément par les recettes UI et la boîte Mission Control.

- `mcFormCliniqueV1` : version publiée `9a87d6c4-4322-43d4-940b-111731450049`, 14 nœuds.
- `mcFormImmotopiaV1` : version publiée `4fe7df76-4715-454b-9f2b-bae092c20ea3`, 14 nœuds.
- Quatre branches POST enregistrées : un mode production et un mode recette par site. Les chemins et clés privés ne figurent pas dans ces preuves.
- Les quatre routes refusent une requête sans authentification avec le **403 natif N8N**. Avec la clé serveur et un corps vide, elles renvoient **400**, avant tout appel de réception MC. Aucun prospect, demande durable ou notification n'a été créé par ces contrôles.
- Les huit credentials et leurs huit rattachements au projet ont été comparés au ledger privé après publication ; zéro import et zéro rotation à cette relecture.
- Les quatre workflows préexistants ont conservé leurs empreintes, états et versions. Les deux anciens workflows actifs ont été réactivés ; le webhook ancien est toujours enregistré. Les deux inactifs sont restés inactifs.

## Rechargement réellement nécessaire

La documentation N8N actuelle annonce un service de publication toutes les quinze secondes. L'image réellement installée est **2.23.2** : son code `dist/commands/publish/workflow.js` utilise `WorkflowRepository.publishVersion` puis indique explicitement qu'un redémarrage est nécessaire. Après publication, les quatre nouveaux chemins restaient en 404 et absents de `webhook_entity` : la publication en base seule n'était donc pas opérationnelle.

La sauvegarde cohérente existante a été recontrôlée (`quick_check=ok`). Zéro exécution `new`/`running` avant intervention. Le seul conteneur `n8n` a été redémarré avec un délai gracieux de 120 secondes, **sans pull, sans recréation ni action sur les autres services**. Santé retrouvée en **10,39 s**, de 22:39:56 à 22:40:06 UTC. Même conteneur, même image et six définitions de workflows identiques avant/après. L'enregistrement des quatre nouveaux chemins et leur authentification ont ensuite été vérifiés à 22:40:37 UTC ; la santé HTTP seule n'a pas servi de preuve d'enregistrement.

Image inchangée : `sha256:8a184acb2efa74a3e3d9d023cd39fa2f423cbc4ff51e999cfcd33566365a0f92`.

## Livraison Mission Control nécessaire à ces workflows

PR31, head `e263a834b70a9b2c7a3325506936b2c1057a0b1a`, CI `44824508789` réussie : **14 630 tests passés, 49 ignorés**, plus **7 tests de contrats N8N**.

Fusion master `4633067261014cd8e255af69774c8920631b9b9d`, pipeline `44826684816` entièrement réussi (checks, image, déploiement). Tests master : **14 625 passés, 54 ignorés**, plus **7 contrats N8N**. Les cinq différences sont les tests existants `render-chromium.test.ts`, ignorés par leur probe d'exécutable Chromium non utilisable sur ce runner ; aucun échec masqué ni relance.

Image MC publiée et téléchargée au même digest `sha256:5a9898c37e63c3837db1891e449f9de549fc26ea806b3da4e0e8c0ff4c937110`. Le contrôle de déploiement authentifié à 22:36:44 UTC retourne HTTP200, ce SHA master exact, base CONNECTED et worker ONLINE. L'accès anonyme reste refusé par le contrôle MFA.

Preuves structurées : `n8n-publication.json`, `n8n-redemarrage.json`, `n8n-webhooks-verifies.json`, `n8n-credentials-verifies.json`. Les logs bruts CI et diagnostics privés restent dans le répertoire de travail exclu `.next/implementation/form-reception/n8n/` ; aucun payload utilisateur ni secret n'est joint.

Documentation officielle consultée : https://docs.n8n.io/deploy/host-n8n/configure-n8n/use-the-command-line.md. Pour cette image, le code installé et les contrôles runtime précisent le comportement réel par rapport à la documentation courante.
