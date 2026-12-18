"""Essais de robot-logs-add-hosts.py sur des copies locales des deux tables.

    python -m unittest discover -s deploy -p test_robot_logs_add_hosts.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("robot-logs-add-hosts.py")
NGINX = (
    'map "$host:$http_user_agent" $mc_seo_robot {\n'
    "    default 0;\n"
    "    ~*^(?:www\\.)?(?:exemple\\.com|sous\\-domaine\\.exemple\\.com|autre\\.cloud):.*Googlebot 1;\n"
    "}\n"
    "access_log /var/log/nginx/robots.jsonl mc_seo_robot_json if=$mc_seo_robot;\n"
)
ENV = (
    "APP_URL=https://tableau.exemple.com\n"
    "INGEST_TOKEN=valeur-factice\n"
    'MC_ROBOTS_SITE_MAP=\'{"exemple.com":"siteaaaa0001","www.exemple.com":"siteaaaa0001","autre.cloud":"sitebbbb0002"}\'\n'
)
AJOUTS = ["nouveau.cloud=sitecccc0003", "second.cloud=sitedddd0004"]


class AjoutHotes(unittest.TestCase):
    def setUp(self):
        self.dossier = tempfile.TemporaryDirectory()
        racine = Path(self.dossier.name)
        self.nginx = racine / "conf.d" / "robots.conf"
        self.env = racine / "prive" / "robot-logs.env"
        self.sauvegardes = racine / "sauvegardes"
        for chemin in (self.nginx.parent, self.env.parent, self.sauvegardes):
            chemin.mkdir()
        self.nginx.write_text(NGINX, encoding="utf-8", newline="")
        self.env.write_text(ENV, encoding="utf-8", newline="")

    def tearDown(self):
        self.dossier.cleanup()

    def lancer(self, *arguments):
        env = {**os.environ, "PYTHONUTF8": "1", "MC_NGINX_MAP": str(self.nginx), "MC_ROBOTS_ENV": str(self.env), "MC_NGINX_BACKUP_DIR": str(self.sauvegardes)}
        # Lu sur l'entrée standard, comme par « ssh serveur 'sudo python3 - ...' < script ».
        return subprocess.run([sys.executable, "-", *arguments], input=SCRIPT.read_bytes(), capture_output=True, env=env)

    def table(self):
        return json.loads(re.search(r"^MC_ROBOTS_SITE_MAP='(.*)'$", self.env.read_text(encoding="utf-8"), re.M).group(1))

    def regle(self):
        ligne = next(l for l in self.nginx.read_text(encoding="utf-8").splitlines() if "Googlebot 1" in l).strip()
        return re.compile(ligne[2:].rsplit(" ", 1)[0], re.I)

    def test_nginx_ajoute_les_hotes_et_sauvegarde_hors_de_conf_d(self):
        self.assertEqual(self.lancer("nginx", *AJOUTS).returncode, 0)
        regle = self.regle()
        for hote, attendu in [("nouveau.cloud", True), ("www.second.cloud", True), ("exemple.com", True), ("sous-domaine.exemple.com", True), ("nouveau.cloud.exemple.org", False), ("xnouveau.cloud", False)]:
            self.assertEqual(bool(regle.search(hote + ":Mozilla/5.0 (compatible; Googlebot/2.1)")), attendu, hote)
        # Une seule ligne a changé, et l'original est gardé hors du dossier que nginx charge.
        avant, apres = NGINX.splitlines(), self.nginx.read_text(encoding="utf-8").splitlines()
        self.assertEqual([i for i, (a, b) in enumerate(zip(avant, apres)) if a != b], [2])
        self.assertEqual([p.read_text(encoding="utf-8") for p in self.sauvegardes.iterdir()], [NGINX])
        self.assertEqual([p.name for p in self.nginx.parent.iterdir()], ["robots.conf"])

    def test_transmetteur_ajoute_l_hote_et_sa_variante_www_sans_toucher_au_reste(self):
        self.assertEqual(self.lancer("transmetteur", *AJOUTS).returncode, 0)
        table = self.table()
        self.assertEqual(len(table), 7)
        self.assertEqual({k: table[k] for k in ("nouveau.cloud", "www.nouveau.cloud", "second.cloud", "www.second.cloud")}, {"nouveau.cloud": "sitecccc0003", "www.nouveau.cloud": "sitecccc0003", "second.cloud": "sitedddd0004", "www.second.cloud": "sitedddd0004"})
        self.assertEqual(table["exemple.com"], "siteaaaa0001")
        self.assertIn("INGEST_TOKEN=valeur-factice\n", self.env.read_text(encoding="utf-8"))

    def test_relance_sans_effet_et_sauvegarde_jamais_ecrasee(self):
        for commande in ("nginx", "transmetteur"):
            self.lancer(commande, *AJOUTS)
        etat = (self.nginx.read_bytes(), self.env.read_bytes())
        for commande in ("nginx", "transmetteur"):
            self.assertEqual(self.lancer(commande, *AJOUTS).returncode, 0)
        self.assertEqual((self.nginx.read_bytes(), self.env.read_bytes()), etat)
        self.assertEqual(len(list(self.sauvegardes.iterdir())), 1)
        # Un second ajout le même jour garde la première sauvegarde (l'original) et en écrit une autre.
        self.lancer("nginx", "troisieme.cloud=siteeeee0005")
        self.assertEqual(sorted(p.read_text(encoding="utf-8") == NGINX for p in self.sauvegardes.iterdir()), [False, True])

    def test_refus_sans_ecriture(self):
        etat = (self.nginx.read_bytes(), self.env.read_bytes())
        refus = [
            ("transmetteur", "autre.cloud=sitezzzz9999"),  # hôte déjà rattaché à un autre site
            ("nginx", "www.exemple.org=siteaaaa0001"),  # www. : la variante est ajoutée d'office
            ("nginx", "Exemple.org;rm=siteaaaa0001"),
            ("nginx", "exemple.org"),
            ("nginx",),
            ("autre", "exemple.org=siteaaaa0001"),
        ]
        for arguments in refus:
            self.assertNotEqual(self.lancer(*arguments).returncode, 0, arguments)
        self.nginx.write_text("server { }\n", encoding="utf-8")
        self.assertNotEqual(self.lancer("nginx", *AJOUTS).returncode, 0)
        self.assertEqual(self.nginx.read_text(encoding="utf-8"), "server { }\n")
        self.assertEqual(self.env.read_bytes(), etat[1])
        self.assertEqual(list(self.sauvegardes.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
