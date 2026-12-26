# Changer le domaine d'un site suivi

Notice écrite le 18 décembre 2026 pour le passage de CliniquePro et d'EcoleDigitale à leurs domaines `cliniquepro.cloud` et `ecoledigitale.cloud`. Elle vaut pour tout site suivi qui change de domaine.

## Ce qu'il ne faut pas faire

Ne changez pas le domaine dans l'écran « Paramètres » du site tant que le site reçoit des formulaires. La réception refuse toute demande dès que le domaine de la source de formulaires diffère de celui du site (`src/lib/crm/site-forms.ts`), et aucun écran ne modifie le domaine d'une source. Le formulaire du site répondrait alors par une erreur, et les demandes seraient perdues.

Le script `scripts/seo/changer-domaine-site.ts` change les deux dans la même transaction.

## Ordre des opérations

| Étape | Où | Ce qui est fait |
|---|---|---|
| 1 | Site | Le site répond sur le nouveau domaine, l'ancien y renvoie en 301. |
| 2 | Tableau de bord | La version qui connaît le nouveau domaine est en ligne (profil de blog). |
| 3 | Tableau de bord | Le script change le domaine du site : simulation, puis écriture. |
| 4 | Serveur des sites | Les journaux de robots consignent le nouveau domaine. |
| 5 | Search Console, Bing | Les nouvelles propriétés sont créées. Un second script change la propriété Search Console du site sans effacer l'historique importé. |

L'étape 2 passe avant l'étape 3 : le blog automatique retrouve le dépôt d'un site par son domaine. Le script refuse d'écrire si le profil de blog du site ne connaît pas le nouveau domaine.

L'étape 2 passe aussi avant l'étape 4. Le transmetteur des journaux renvoie le même lot tant que le tableau de bord ne l'a pas accepté. Une version qui ne connaît pas le nouveau domaine refuse le lot, et le transmetteur reste alors arrêté pour tous les sites. Rien n'est perdu pendant ce temps : l'envoi reprend dès que le lot est accepté.

Entre l'étape 1 et l'étape 3, le tableau de bord interroge encore l'ancienne adresse, qui ne répond plus que par une redirection. Le contrôle fait après chaque mise en ligne refuse une redirection vers un autre domaine : il échoue pour ce site pendant cet intervalle, et les autres lectures de pages peuvent échouer aussi. Gardez l'intervalle court.

## Étape 2 : déclarer le nouveau domaine dans le profil de blog

Dans `src/lib/seo/superviseur/blog/site-profiles.ts`, mettez le nouveau domaine **en premier** dans `exactDomains` et dans `siteMatcher`, et gardez l'ancien à la suite. Le premier domaine de la liste est le domaine en vigueur ; les suivants sont des alias du même site. Grâce à eux :

- les positions relevées sous l'ancienne adresse restent reconnues comme celles du site ;
- une même page vue sous l'ancien puis sous le nouveau domaine n'est pas comptée comme un changement de page classée, ni signalée comme une cannibalisation.

## Étape 3 : changer le domaine

Sur le serveur du tableau de bord, depuis le dossier de l'application.

Faites d'abord une sauvegarde de la base :

```sh
bash deploy/backup.sh
```

Lancez la simulation. Elle n'écrit rien et décrit ce qui serait fait :

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=<id du site> --de=<ancien domaine> --vers=<nouveau domaine> --portee=DOMAIN
```

Lisez les lignes « à faire », « À savoir » et « REFUS ». S'il n'y a aucun refus, relancez la même commande suivie de `--execute`.

`--portee=DOMAIN` convient à un nouveau domaine entier (`exemple.com`). Sans cette option, la portée actuelle du site est gardée.

### Ce que le script change

- le domaine et la valeur de portée du site ;
- le domaine de sa source de formulaires ;
- le domaine recopié sur ses mots-clés ;
- les adresses de réglage encore écrites sous l'ancien domaine : page cible des mots-clés, pages clés contrôlées après une mise en ligne, pages surveillées, adresse inspectée chaque semaine dans Search Console (collecte planifiée).

Une page surveillée déjà présente sous le nouveau domaine fait doublon avec celle de l'ancien : la ligne de l'ancien domaine est retirée.

### Ce que le script ne change pas

- **L'historique.** Relevés de positions, données Search Console et Bing, audits, recommandations et backlinks gardent les adresses de leur époque. Pour Search Console, l'étape 5 ramène ensuite les pages sous le nouveau domaine.
- **La propriété Search Console.** Voir l'étape 5.
- **Les journaux de robots.** Voir l'étape 4.
- **Umami.** Le tableau de bord lit les visites par l'identifiant du site Umami, pas par le domaine.

### Retour arrière

Relancez le script en inversant `--de` et `--vers`. Les pages surveillées retirées comme doublons ne sont pas recréées par le retour arrière.

### Commandes pour CliniquePro et EcoleDigitale

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=cmvhona6x000f20n4dvwtrj2a --de=cliniquepro-web.allianceconsultants.net --vers=cliniquepro.cloud --portee=DOMAIN
```

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=cmvhona72000g20n4yo16hzha --de=ecoledigitale.allianceconsultants.net --vers=ecoledigitale.cloud --portee=DOMAIN
```

Après l'écriture pour CliniquePro, envoyez une demande de démonstration depuis `https://cliniquepro.cloud` et vérifiez qu'elle arrive dans la boîte de réception du tableau de bord. EcoleDigitale n'a pas de source de formulaires.

## Étape 4 : journaux de robots

Sur le serveur qui sert les sites, deux tables décident de ce qui est compté :

- `/etc/nginx/conf.d/mission-control-seo-robots.conf` : les hôtes que nginx consigne ;
- `/etc/mission-control/robot-logs.env` : le site auquel le transmetteur rattache chaque hôte.

Tant que le nouveau domaine n'y figure pas, les passages de Googlebot sur ce domaine ne sont pas comptés.

Laissez l'ancien domaine dans les deux tables. Le tableau de bord compte les passages sur le domaine en vigueur du site, que le site porte déjà ce domaine ou encore l'ancien. Il écarte les passages sur une ancienne adresse dès que le site porte le nouveau domaine : ce sont des redirections, pas des lectures du site.

Ne modifiez la table du transmetteur que si la dernière ligne de `/var/log/mission-control-robot-forwarder.log` dit `sent` ou `idle`. Si elle dit `refused` ou `ambiguous`, un lot attend d'être renvoyé à l'identique : changer la table à ce moment arrête le transmetteur (`PENDING_LOG_CHANGED`).

Le script `deploy/robot-logs-add-hosts.py` ajoute les hôtes aux deux tables. Il sauvegarde chaque fichier avant de le réécrire, ne fait rien si les hôtes y sont déjà, et s'arrête sans écrire si un fichier n'a pas la forme attendue. Il n'a pas besoin d'être copié sur le serveur : depuis un poste qui a le dépôt, passez-le par l'entrée standard.

```sh
ssh <serveur des sites> 'sudo python3 - transmetteur cliniquepro.cloud=cmvhona6x000f20n4dvwtrj2a ecoledigitale.cloud=cmvhona72000g20n4yo16hzha' < deploy/robot-logs-add-hosts.py
```

```sh
ssh <serveur des sites> 'sudo python3 - nginx cliniquepro.cloud=cmvhona6x000f20n4dvwtrj2a ecoledigitale.cloud=cmvhona72000g20n4yo16hzha' < deploy/robot-logs-add-hosts.py
```

```sh
ssh <serveur des sites> 'sudo nginx -t && sudo systemctl reload nginx'
```

Si `nginx -t` échoue, remettez la sauvegarde que le script a annoncée, puis relancez `nginx -t`.

Le transmetteur relit sa table à chaque passage : rien à redémarrer. La variante `www.` de chaque hôte est ajoutée d'office.

Contrôlez ensuite le journal du transmetteur : une ligne `sent` doit suivre le premier passage de Googlebot sur le nouveau domaine. Une ligne `refused` avec `"http":400` signale que le tableau de bord en ligne ne connaît pas encore ce domaine (étape 2).

## Étape 5 : Search Console et Bing

### Search Console

Le script de l'étape 3 laisse la propriété Search Console telle quelle. Tant qu'elle désigne l'ancienne adresse :

- les imports continuent depuis l'ancienne propriété ;
- les clics et les affichages du nouveau domaine ne sont pas importés ;
- les inspections automatiques d'indexation s'arrêtent, parce que la propriété et le domaine du site ne correspondent plus.

Il y a deux façons de changer la propriété. Elles n'ont pas le même effet.

| | Script `changer-propriete-search-console.ts` | Écran « Paramètres » du site |
|---|---|---|
| Historique déjà importé | gardé | effacé |
| Pages de l'historique | ramenées sous le nouveau domaine | sans objet |
| Ancienne propriété | encore lue, en complément de la nouvelle | plus lue |
| Collecte suivante | quotidienne, comme d'habitude | reprise de seize mois depuis la nouvelle propriété |
| À utiliser quand | le site a changé de domaine | la propriété renseignée était la mauvaise |

#### Avant de lancer le script

1. Le domaine du site est déjà le nouveau (étape 3).
2. Dans Search Console, la propriété du nouveau domaine existe : préfixe d'URL (`https://exemple.com/`) ou domaine (`sc-domain:exemple.com`).
3. Le compte de service du tableau de bord y est ajouté : Paramètres, Utilisateurs et autorisations, accès « Restreint ». Le script refuse d'écrire tant qu'il ne peut pas lire cette propriété.
4. L'ancienne propriété n'est pas supprimée, et le compte de service y garde son accès. Google y compte encore, pendant des semaines, les clics qui arrivent par l'ancienne adresse.

L'ancienne propriété doit être un préfixe d'URL. Une ancienne propriété de type domaine mêle plusieurs adresses : le script la refuse, et il ne reste alors que l'écran « Paramètres ».

#### Lancer le script

Sur le serveur du tableau de bord, faites une sauvegarde de la base, puis lancez la simulation :

```sh
bash deploy/backup.sh
```

```sh
docker exec mission-control npx tsx scripts/seo/changer-propriete-search-console.ts --site=<id du site> --de=<propriété actuelle> --vers=<nouvelle propriété> --depuis=<AAAA-MM-JJ>
```

Écrivez les deux propriétés comme Search Console les affiche, barre finale comprise pour un préfixe d'URL. Lisez les lignes « à faire », « À savoir » et « REFUS ». S'il n'y a aucun refus, relancez la même commande suivie de `--execute`.

`--depuis` est le jour où le nouveau domaine a été mis en ligne. La collecte suivante relit alors les deux propriétés à partir de ce jour, trente jours au plus. Sans cette option, elle ne relit que les quatre derniers jours disponibles : lancé plus tard, le script laisserait de côté les premiers jours du nouveau domaine.

Le seul appel réseau du script est la lecture de la liste des propriétés que le compte de service peut lire.

#### Ce que le script fait

- il écrit la nouvelle propriété sur le site et garde l'ancienne, que les collectes continuent de lire ;
- il ramène sous le nouveau domaine les pages des lignes déjà importées, jour par jour, puis recalcule les agrégats. Aucune ligne n'est effacée, aucun chiffre ne change ;
- il garde le journal des collectes : la collecte suivante est une collecte quotidienne, pas une reprise de seize mois.

Ensuite, à chaque collecte, le tableau de bord lit les deux propriétés. Les pages de l'ancienne sont ramenées sous le nouveau domaine, et les chiffres des deux sont additionnés. Une page garde ainsi une seule histoire, avant et après le changement.

Si Google refuse un jour l'accès à l'ancienne propriété, la collecte continue avec la nouvelle seule et l'écrit dans les journaux du serveur. Elle ne réécrit pas alors les jours déjà importés qui sortent de la fenêtre quotidienne : ils gardent les chiffres des deux propriétés. Une relecture demandée par `--depuis` reste en attente jusqu'au retour de l'accès, trente jours au plus. Une panne passagère suit les reprises habituelles.

Interrompu pendant la réécriture des pages ou avant le recalcul des agrégats, le script se relance tel quel et termine ce qui reste. Relancé une fois terminé, il ne fait rien.

Avec une nouvelle propriété de type domaine, les pages de l'ancienne propriété sont ramenées sous `https://<domaine du site>/`, sans « www. ». Si le site est servi sous « www. », utilisez la propriété « préfixe d'URL » `https://www.<domaine>/` : sinon une même page aurait deux adresses. Les deux sites `.cloud` sont servis sans « www. » (vérifié le 19 décembre 2026).

#### Ce qu'il ne faut pas faire ensuite

Ne changez pas la propriété dans l'écran « Paramètres » : ce changement efface l'historique importé, et avec lui la lecture de l'ancienne propriété.

Aucun écran ne retire l'ancienne propriété. La lire coûte trois requêtes de plus par collecte.

#### Retour arrière

Le script n'a pas de sens inverse. Le retour est la sauvegarde faite juste avant l'écriture. Elle fait perdre tout ce que le tableau de bord a enregistré depuis : ne l'utilisez que dans les minutes qui suivent.

#### Commandes pour CliniquePro et EcoleDigitale

Les deux sites sont passés à leur nouveau domaine le 18 décembre 2026.

```sh
docker exec mission-control npx tsx scripts/seo/changer-propriete-search-console.ts --site=cmvhona6x000f20n4dvwtrj2a --de=https://cliniquepro-web.allianceconsultants.net/ --vers=sc-domain:cliniquepro.cloud --depuis=2026-12-18
```

```sh
docker exec mission-control npx tsx scripts/seo/changer-propriete-search-console.ts --site=cmvhona72000g20n4yo16hzha --de=https://ecoledigitale.allianceconsultants.net/ --vers=sc-domain:ecoledigitale.cloud --depuis=2026-12-18
```

Les deux nouvelles propriétés sont de type domaine. Le 19 décembre 2026, le compte de service lisait déjà les deux nouvelles et les deux anciennes.

### Bing

Le tableau de bord retrouve le site dans Bing Webmaster Tools par son domaine. Tant que le nouveau domaine n'y est pas ajouté, la collecte Bing de ce site répond qu'aucun site ne correspond. Rien n'est à régler dans le tableau de bord.

## Effets attendus après le changement

- **Search Console.** Après l'étape 5, chaque page a une seule histoire, sous le nouveau domaine. Avant l'étape 5, les pages importées portent encore l'ancien domaine.
- **Autres données.** Relevés de positions, audits et backlinks gardent les adresses de leur époque. L'inventaire des contenus peut montrer une même page deux fois pendant la transition.
- **Audit.** Jusqu'au prochain audit, les pages auditées portent l'ancienne adresse : leur trafic Search Console n'est pas affiché à côté des problèmes.
- **Recommandations Search Console.** Une recommandation déjà traitée ou rejetée peut réapparaître une fois : son identité contient l'adresse de la page, qui a changé.
- **Backlinks et concurrents.** Le premier relevé du nouveau domaine est un relevé payant, sans cache. Les liens qui pointent vers l'ancien domaine ne figurent plus dans « à récupérer ».
- **Mesure d'effet.** Après l'étape 5, une correction enregistrée sous l'ancienne adresse est mesurée sur les données de la page sous le nouveau domaine, avant et après le changement. Avant l'étape 5, elle n'est mesurée que sur les chiffres de l'ancienne propriété, qui baissent à mesure que Google remplace les adresses.

## Formulaires : scripts d'activation

Les scripts de `deploy/n8n/site-forms/` et le registre privé des clés gardent le domaine du jour de l'activation. Ils ne servent pas au fonctionnement courant de la réception. Voir la section « Changement de domaine d'un site » de `deploy/n8n/site-forms/README.md` avant de les relancer.
