# Acheminer les observations de robots

Le transmetteur lit un journal nginx JSONL existant sur le serveur du site. Chaque invocation envoie au plus 100 événements et lit au plus 1 Mio. Il faut Node 20 ou ultérieur, `flock`, la lecture du journal et un dossier de curseur accessible en écriture au compte cron.

Copier `deploy/robot-logs.env.example` dans `/etc/mission-control/robot-logs.env`, restreindre ses droits à 600, puis renseigner le jeton d’ingestion du dashboard et les véritables `Site.id` dans `MC_ROBOTS_SITE_MAP`. Exemple de structure de correspondance, avec valeurs à remplacer, `'{"domaine-du-site":"Site.id"}'`. Le fichier et le jeton restent sur le serveur.

Le format JSONL attendu contient les champs nginx `time_iso8601`, `remote_addr`, `host`, `request_uri`, `status` et `http_user_agent`. Les valeurs de chaînes doivent être échappées en JSON. Une directive nginx adaptée à un journal configuré par l’administrateur peut utiliser ce format.

```nginx
log_format mission_control_robots escape=json '{"time_iso8601":"$time_iso8601","remote_addr":"$remote_addr","host":"$host","request_uri":"$uri","status":$status,"http_user_agent":"$http_user_agent"}';
```

L’emplacement et l’activation du journal sont à adapter à la configuration existante, puis à vérifier avec `nginx -t`. Le transmetteur n’édite aucun fichier nginx.

Un hôte n’est compté que s’il figure dans les deux tables : celle de nginx, qui décide quels hôtes sont consignés, et `MC_ROBOTS_SITE_MAP`, qui rattache chaque hôte à un `Site.id`. La correspondance est exacte : `www.exemple.com` et `exemple.com` sont deux entrées. Quand un site change de domaine ou qu’un site s’ajoute, `deploy/robot-logs-add-hosts.py` ajoute l’hôte et sa variante `www.` aux deux tables, avec sauvegarde ; il ne recharge pas nginx. Le tableau de bord en ligne doit déjà connaître le nouveau domaine du site : sinon il refuse le lot et le transmetteur, qui renvoie le même lot tant qu’il n’est pas accepté, reste arrêté pour tous les sites. Voir `docs/seo/CHANGEMENT-DOMAINE-SITE.md`.

Depuis le checkout déployé, exécuter `bash deploy/forward-robot-logs.sh`. Une ligne cron possible est ci-dessous, après remplacement du chemin par le checkout réellement installé.

```cron
* * * * * cd /chemin/mission-control && bash deploy/forward-robot-logs.sh >> /var/log/mission-control-robot-forwarder.log 2>&1
```

Le wrapper `flock` garantit une seule invocation par curseur et libère le verrou après un arrêt du processus. Les erreurs réseau conservent l’offset et augmentent le compteur `failures` du curseur. Le prochain passage rejoue le même identifiant de lot. Le serveur conserve le reçu du lot et ses agrégats dans une transaction, ce qui évite de compter deux fois un lot accepté dont la réponse a été perdue.

Le curseur conserve l’inode, l’offset et un compteur d’échecs. Sa mise à jour est atomique après acquittement. Une rotation vers `.1` est suivie jusqu’à la fin de l’ancien fichier. Un changement d’inode sans fichier précédent disponible ou une troncature produit `rotationGap: true`. Une ligne partiellement écrite attend le prochain passage. Une ligne de plus de 16 Kio est refusée pour éviter une lecture mémoire non bornée.

Les paramètres de requête sont supprimés avant l’envoi. Les IP et user-agents ne sont transmis qu’en mémoire pour vérifier l’identité Googlebot par DNS inverse et direct. Le dashboard conserve les agrégats par jour et chemin pendant 30 jours et les reçus techniques de déduplication pendant 90 jours. La rotation et la conservation des journaux nginx sources restent celles du serveur qui les produit.

L’envoi d’événements déclarés Googlebot ne prouve pas leur identité. Le dashboard filtre les événements avec son propre contrôle DNS. Les autres robots ne sont pas déclarés comme vérifiés par cette première intégration.
