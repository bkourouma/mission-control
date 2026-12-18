#!/usr/bin/env python3
"""Ajoute des hôtes aux journaux de robots, sur le serveur qui sert les sites (voir deploy/ROBOT-LOGS.md).

Deux tables, une par commande :
  nginx         quels hôtes nginx consigne dans le journal des robots (une expression régulière)
  transmetteur  à quel Site.id le transmetteur rattache chaque hôte (MC_ROBOTS_SITE_MAP)

Usage, en root sur le serveur des sites :
  python3 robot-logs-add-hosts.py nginx        exemple.com=<Site.id> [autre.com=<Site.id> ...]
  python3 robot-logs-add-hosts.py transmetteur exemple.com=<Site.id> [autre.com=<Site.id> ...]

Sans effet si les hôtes y sont déjà. Le fichier est sauvegardé avant d'être réécrit, et rien n'est écrit si sa forme n'est pas
celle attendue. La commande « nginx » ne recharge pas nginx : lancer ensuite « nginx -t », puis recharger seulement s'il réussit.
Le transmetteur relit sa table à chaque passage : rien à redémarrer. Aucun secret n'est affiché.
"""
import datetime
import json
import os
import re
import shutil
import sys

NGINX = os.environ.get("MC_NGINX_MAP", "/etc/nginx/conf.d/mission-control-seo-robots.conf")
ENV = os.environ.get("MC_ROBOTS_ENV", "/etc/mission-control/robot-logs.env")
# Hors de conf.d : nginx charge tout ce qui s'y termine par .conf, une sauvegarde n'a rien à y faire.
SAUVEGARDES_NGINX = os.environ.get("MC_NGINX_BACKUP_DIR", "/etc/nginx")


def lire(chemin):
    with open(chemin, encoding="utf-8", newline="") as fichier:
        return fichier.read()


def ecrire(chemin, texte):
    with open(chemin, "w", encoding="utf-8", newline="") as fichier:
        fichier.write(texte)


def sauvegarder(chemin, dossier=None):
    base = os.path.join(dossier or os.path.dirname(chemin), os.path.basename(chemin) + ".bak-" + datetime.date.today().isoformat())
    cible, n = base, 1
    while os.path.exists(cible):  # ne jamais écraser une sauvegarde : la première est l'original
        n += 1
        cible = "%s-%d" % (base, n)
    shutil.copy2(chemin, cible)
    return cible


def ajouts(arguments):
    table = {}
    for argument in arguments:
        hote, _, site = argument.partition("=")
        if not re.fullmatch(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?", hote) or "." not in hote or hote.startswith("www.") or not re.fullmatch(r"[a-z0-9]{8,40}", site):
            sys.exit("ARRET : « %s » n'est pas de la forme hote=Site.id (hôte en minuscules, sans www.)." % argument)
        table[hote] = site
    if not table:
        sys.exit("ARRET : aucun hôte donné.")
    return table


def echapper(hote):
    return hote.replace(".", "\\.").replace("-", "\\-")


def table_nginx(demandes):
    texte = lire(NGINX)
    trouve = re.findall(r"\(\?:www\\\.\)\?\(\?:([^)\s]*)\):\.\*Googlebot 1;", texte)
    if len(trouve) != 1:
        sys.exit("ARRET : la ligne des hôtes de la table nginx n'a pas la forme attendue, rien n'est modifié.")
    hotes = trouve[0].split("|")
    manquants = [echapper(h) for h in demandes if echapper(h) not in hotes]
    if not manquants:
        print("table nginx : déjà à jour")
        return
    copie = sauvegarder(NGINX, SAUVEGARDES_NGINX)
    ecrire(NGINX, texte.replace("(?:" + trouve[0] + "):", "(?:" + "|".join(hotes + manquants) + "):"))
    print("table nginx : %d hôte(s) ajouté(s), sauvegarde %s" % (len(manquants), copie))
    print("à faire maintenant : nginx -t, puis recharger nginx seulement s'il réussit")


def table_transmetteur(demandes):
    texte = lire(ENV)
    lignes = re.findall(r"^MC_ROBOTS_SITE_MAP='(\{.*\})'\r?$", texte, re.M)
    if len(lignes) != 1:
        sys.exit("ARRET : la ligne MC_ROBOTS_SITE_MAP n'a pas la forme attendue, rien n'est modifié.")
    table = json.loads(lignes[0])
    avant = len(table)
    for hote, site in demandes.items():
        for nom in (hote, "www." + hote):
            if table.get(nom, site) != site:
                sys.exit("ARRET : %s est déjà rattaché à un autre site, rien n'est modifié." % nom)
            table[nom] = site
    if len(table) == avant:
        print("table du transmetteur : déjà à jour")
        return
    copie = sauvegarder(ENV)
    ecrire(ENV, texte.replace("MC_ROBOTS_SITE_MAP='" + lignes[0] + "'", "MC_ROBOTS_SITE_MAP='" + json.dumps(table, separators=(",", ":")) + "'"))
    print("table du transmetteur : %d hôte(s) ajouté(s), sauvegarde %s" % (len(table) - avant, copie))


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("nginx", "transmetteur"):
        sys.exit("usage : robot-logs-add-hosts.py nginx|transmetteur hote=Site.id [hote=Site.id ...]")
    (table_nginx if sys.argv[1] == "nginx" else table_transmetteur)(ajouts(sys.argv[2:]))
