import { describe, expect, it } from "vitest";
import { activeItemId, navItems, switchSitePath } from "./nav-items";

describe("navItems", () => {
  it("hors site : Projets et Nouveau site", () => {
    expect(navItems(null).map((i) => i.id)).toEqual(["superviseur", "projets", "dossiers", "autopilote", "autopilote-reglages", "bing-tous", "nouveau"]);
  });

  it("dans un site : ordre complet, Paramètres en dernier, plus aucune entrée « Bientôt »", () => {
    const items = navItems("abc");
    expect(items.map((i) => i.id)).toEqual([
      "superviseur", "projets", "dossiers", "autopilote", "autopilote-reglages", "bing-tous", "vue-ensemble", "search-console", "bing", "trafic", "contenus", "positions",
      "concurrents", "agent", "audit", "mots-cles", "redaction", "backlinks", "visibilite-ia", "robots", "originalite", "alertes", "actions", "rapports",
      "autopilote-site", "parametres",
    ]);
    expect(items.find((i) => i.id === "trafic")?.href).toBe("/seo/abc/trafic");
    expect(items.filter((i) => i.section === "soon")).toEqual([]);
    expect(items.every((i) => !i.disabled && i.href !== null)).toBe(true);
    const site = items.filter((i) => i.section === "site");
    expect(site[site.length - 1].id).toBe("parametres");
  });

  it("Alertes, Actions, Rapports : entrées de site actives, entre Rédaction et Paramètres", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("alertes")).toBe(ids.indexOf("originalite") + 1);
    expect(ids.indexOf("actions")).toBe(ids.indexOf("alertes") + 1);
    expect(ids.indexOf("rapports")).toBe(ids.indexOf("actions") + 1);
    expect(ids.indexOf("autopilote-site")).toBe(ids.indexOf("rapports") + 1);
    expect(ids.indexOf("parametres")).toBe(ids.indexOf("autopilote-site") + 1);
    expect(items.find((i) => i.id === "alertes")).toMatchObject({ href: "/seo/abc/alertes", section: "site", disabled: false, label: "Alertes" });
    expect(items.find((i) => i.id === "actions")).toMatchObject({ href: "/seo/abc/actions", section: "site", disabled: false, label: "Actions" });
    expect(items.find((i) => i.id === "rapports")).toMatchObject({ href: "/seo/abc/rapports", section: "site", disabled: false, label: "Rapports" });
  });

  it("Backlinks et Visibilité IA : entrées de site actives, entre Rédaction et Alertes", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("backlinks")).toBe(ids.indexOf("redaction") + 1);
    expect(ids.indexOf("visibilite-ia")).toBe(ids.indexOf("backlinks") + 1);
    expect(items.find((i) => i.id === "backlinks")).toMatchObject({ href: "/seo/abc/backlinks", section: "site", disabled: false, label: "Backlinks" });
    expect(items.find((i) => i.id === "visibilite-ia")).toMatchObject({ href: "/seo/abc/visibilite-ia", section: "site", disabled: false, label: "Visibilité IA" });
  });

  it("Backlinks et Visibilité IA : identifiant encodé, absentes hors site", () => {
    for (const id of ["backlinks", "visibilite-ia"]) {
      expect(navItems("a b").find((i) => i.id === id)?.href).toBe(`/seo/a%20b/${id}`);
      expect(navItems(null).some((i) => i.id === id)).toBe(false);
    }
  });

  it("Alertes, Actions, Rapports : identifiant encodé, absentes hors site", () => {
    for (const id of ["alertes", "actions", "rapports"]) {
      expect(navItems("a b").find((i) => i.id === id)?.href).toBe(`/seo/a%20b/${id}`);
      expect(navItems(null).some((i) => i.id === id)).toBe(false);
    }
  });

  it("Mots-clés et Rédaction : entrées de site actives, juste après Audit", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("mots-cles")).toBe(ids.indexOf("audit") + 1);
    expect(ids.indexOf("redaction")).toBe(ids.indexOf("mots-cles") + 1);
    expect(items.find((i) => i.id === "mots-cles")).toMatchObject({ href: "/seo/abc/mots-cles", section: "site", disabled: false, label: "Mots-clés" });
    expect(items.find((i) => i.id === "redaction")).toMatchObject({ href: "/seo/abc/redaction", section: "site", disabled: false, label: "Rédaction" });
  });

  it("Mots-clés et Rédaction : identifiant encodé, absentes hors site", () => {
    expect(navItems("a b").find((i) => i.id === "mots-cles")?.href).toBe("/seo/a%20b/mots-cles");
    expect(navItems("a b").find((i) => i.id === "redaction")?.href).toBe("/seo/a%20b/redaction");
    expect(navItems(null).some((i) => i.id === "mots-cles" || i.id === "redaction")).toBe(false);
  });

  it("Concurrents : entrée de site activée, juste après Positions", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("concurrents")).toBe(ids.indexOf("positions") + 1);
    expect(items.find((i) => i.id === "concurrents")).toMatchObject({ href: "/seo/abc/concurrents", section: "site", disabled: false, label: "Concurrents" });
  });
});

describe("Robots", () => {
  it("entrée de site active vers /robots, juste après Visibilité IA", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("robots")).toBe(ids.indexOf("visibilite-ia") + 1);
    expect(items.find((i) => i.id === "robots")).toMatchObject({ href: "/seo/abc/robots", section: "site", disabled: false, label: "Robots" });
  });
  it("encode l'identifiant du site et n'existe pas hors site", () => {
    expect(navItems("a b").find((i) => i.id === "robots")?.href).toBe("/seo/a%20b/robots");
    expect(navItems(null).some((i) => i.id === "robots")).toBe(false);
  });
  it("active pour la section et ses sous-chemins, sans confusion avec un segment voisin", () => {
    const items = navItems("abc");
    for (const path of ["/seo/abc/robots", "/seo/abc/robots/", "/seo/abc/robots/sous-page"]) expect(activeItemId(items, path)).toBe("robots");
    expect(activeItemId(items, "/seo/abc/robots-x")).toBe("vue-ensemble");
  });
});

describe("Originalité", () => {
  it("entrée de site active vers /originalite, entre Robots et Alertes", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("originalite")).toBe(ids.indexOf("robots") + 1);
    expect(items.find((i) => i.id === "originalite")).toMatchObject({ href: "/seo/abc/originalite", section: "site", disabled: false, label: "Originalité" });
  });
  it("encode l'identifiant du site et n'existe pas hors site", () => {
    expect(navItems("a b").find((i) => i.id === "originalite")?.href).toBe("/seo/a%20b/originalite");
    expect(navItems(null).some((i) => i.id === "originalite")).toBe(false);
  });
  it("active pour la section et ses sous-chemins, sans confusion avec un segment voisin", () => {
    const items = navItems("abc");
    for (const path of ["/seo/abc/originalite", "/seo/abc/originalite/", "/seo/abc/originalite/sous-page"]) expect(activeItemId(items, path)).toBe("originalite");
    expect(activeItemId(items, "/seo/abc/originalite-x")).toBe("vue-ensemble");
  });
  it("conserve le chemin au changement de site", () => {
    expect(switchSitePath("/seo/abc/originalite", "xyz")).toBe("/seo/xyz/originalite");
  });
});

describe("Autopilote", () => {
  it("navigation globale : Journal de l'autopilote puis Réglages de l'autopilote, après Dossiers, hors site comme dans un site", () => {
    for (const items of [navItems(null), navItems("abc")]) {
      const ids = items.map((i) => i.id);
      expect(ids.indexOf("autopilote")).toBe(ids.indexOf("dossiers") + 1);
      expect(ids.indexOf("autopilote-reglages")).toBe(ids.indexOf("autopilote") + 1);
      expect(items.find((i) => i.id === "autopilote")).toMatchObject({ href: "/seo/autopilote", section: "global", disabled: false, label: "Journal de l'autopilote" });
      expect(items.find((i) => i.id === "autopilote-reglages")).toMatchObject({
        href: "/seo/autopilote/reglages",
        section: "global",
        disabled: false,
        label: "Réglages de l'autopilote",
      });
    }
  });
  it("navigation d'un site : entrée Autopilote vers l'état des lieux, juste avant Paramètres, identifiant encodé, absente hors site", () => {
    const items = navItems("a b");
    expect(items.find((i) => i.id === "autopilote-site")).toMatchObject({ href: "/seo/a%20b/autopilote", section: "site", disabled: false, label: "Autopilote" });
    expect(navItems(null).some((i) => i.id === "autopilote-site")).toBe(false);
  });
  it("le journal et les réglages sont actifs sur leurs chemins, la plus précise l'emporte", () => {
    for (const items of [navItems(null), navItems("abc")]) {
      expect(activeItemId(items, "/seo/autopilote")).toBe("autopilote");
      expect(activeItemId(items, "/seo/autopilote/")).toBe("autopilote");
      expect(activeItemId(items, "/seo/autopilote/journal")).toBe("autopilote");
      expect(activeItemId(items, "/seo/autopilote/reglages")).toBe("autopilote-reglages");
      expect(activeItemId(items, "/seo/autopilote/reglages/")).toBe("autopilote-reglages");
      expect(activeItemId(items, "/seo/autopilote-x")).not.toBe("autopilote");
    }
  });
  it("l'état des lieux d'un site active l'entrée du site, jamais l'entrée globale", () => {
    const items = navItems("abc");
    expect(activeItemId(items, "/seo/abc/autopilote")).toBe("autopilote-site");
    expect(activeItemId(items, "/seo/abc/autopilote/")).toBe("autopilote-site");
    expect(activeItemId(items, "/seo/abc/autopilote-x")).toBe("vue-ensemble");
  });
  it("changer de site depuis une page globale de l'autopilote ouvre la vue d'ensemble du nouveau site", () => {
    expect(switchSitePath("/seo/autopilote", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/autopilote/reglages", "xyz")).toBe("/seo/xyz");
  });
  it("changer de site depuis l'état des lieux d'un site garde la page", () => {
    expect(switchSitePath("/seo/abc/autopilote", "xyz")).toBe("/seo/xyz/autopilote");
  });
});

describe("Audit", () => {
  it("entrée de site active vers /audit, plus « Bientôt »", () => {
    expect(navItems("abc").find((i) => i.id === "audit")).toMatchObject({ href: "/seo/abc/audit", section: "site", disabled: false, label: "Audit" });
  });
  it("encode l'identifiant du site", () => {
    expect(navItems("a b").find((i) => i.id === "audit")?.href).toBe("/seo/a%20b/audit");
  });
});

describe("activeItemId", () => {
  const items = navItems("abc");
  it("vue d'ensemble : chemin exact, avec ou sans barre finale", () => {
    expect(activeItemId(items, "/seo/abc")).toBe("vue-ensemble");
    expect(activeItemId(items, "/seo/abc/")).toBe("vue-ensemble");
  });
  it("vue d'ensemble : sous-chemin sans entrée plus précise", () => {
    expect(activeItemId(items, "/seo/abc/page-inconnue")).toBe("vue-ensemble");
  });
  it("les autres entrées : préfixe", () => {
    expect(activeItemId(items, "/seo/abc/search-console")).toBe("search-console");
    expect(activeItemId(items, "/seo/abc/positions/detail")).toBe("positions");
    expect(activeItemId(items, "/seo/abc/parametres")).toBe("parametres");
    expect(activeItemId(items, "/seo/abc/positions/vue-ensemble")).toBe("positions");
    expect(activeItemId(items, "/seo/abc/concurrents")).toBe("concurrents");
    expect(activeItemId(items, "/seo/abc/concurrents/exemple.fr")).toBe("concurrents");
  });
  it("Audit : actif pour /audit et tous ses sous-chemins, jamais Vue d'ensemble", () => {
    for (const path of ["/seo/abc/audit", "/seo/abc/audit/", "/seo/abc/audit/problemes", "/seo/abc/audit/pages/xyz", "/seo/abc/audit/vitesse"]) {
      expect(activeItemId(items, path)).toBe("audit");
    }
  });
  it("un segment qui commence comme « audit » n'active pas Audit", () => {
    expect(activeItemId(items, "/seo/abc/auditeur")).toBe("vue-ensemble");
  });
  it("Mots-clés : actif pour /mots-cles et ses sous-chemins", () => {
    for (const path of ["/seo/abc/mots-cles", "/seo/abc/mots-cles/", "/seo/abc/mots-cles/idees", "/seo/abc/mots-cles/strategie", "/seo/abc/mots-cles/listes/l1"]) {
      expect(activeItemId(items, path)).toBe("mots-cles");
    }
  });
  it("Rédaction : active pour /redaction et ses sous-chemins, dont un document", () => {
    for (const path of ["/seo/abc/redaction", "/seo/abc/redaction/", "/seo/abc/redaction/fiche-site", "/seo/abc/redaction/optimiser", "/seo/abc/redaction/doc1"]) {
      expect(activeItemId(items, path)).toBe("redaction");
    }
  });
  it("un segment qui commence comme « redaction » ou « mots-cles » n'active pas l'entrée", () => {
    expect(activeItemId(items, "/seo/abc/redactions")).toBe("vue-ensemble");
    expect(activeItemId(items, "/seo/abc/mots-cles-autres")).toBe("vue-ensemble");
  });
  it("Alertes, Actions, Rapports : actifs pour la section et ses sous-chemins", () => {
    for (const id of ["alertes", "actions", "rapports"]) {
      for (const path of [`/seo/abc/${id}`, `/seo/abc/${id}/`, `/seo/abc/${id}/sous-page`]) expect(activeItemId(items, path)).toBe(id);
    }
    expect(activeItemId(items, "/seo/abc/rapports/rep1")).toBe("rapports");
  });
  it("Backlinks et Visibilité IA : actifs pour la section et ses sous-chemins, sans confusion avec un segment voisin", () => {
    for (const id of ["backlinks", "visibilite-ia"]) {
      for (const path of [`/seo/abc/${id}`, `/seo/abc/${id}/`, `/seo/abc/${id}/sous-page`]) expect(activeItemId(items, path)).toBe(id);
      expect(activeItemId(items, `/seo/abc/${id}-x`)).toBe("vue-ensemble");
    }
  });
  it("Audit : l'onglet Données structurées garde l'entrée Audit active", () => {
    expect(activeItemId(items, "/seo/abc/audit/donnees-structurees")).toBe("audit");
  });
  it("un segment qui commence comme « alertes », « actions » ou « rapports » n'active pas l'entrée", () => {
    for (const path of ["/seo/abc/alertes-x", "/seo/abc/actions-x", "/seo/abc/rapports-x"]) expect(activeItemId(items, path)).toBe("vue-ensemble");
  });
  it("Projets n'est jamais actif dans un site", () => {
    expect(activeItemId(items, "/seo/abc")).not.toBe("projets");
  });
  it("Dossiers : /seo/dossiers active l'entrée dossiers, jamais Projets", () => {
    expect(activeItemId(items, "/seo/dossiers")).toBe("dossiers");
    expect(activeItemId(items, "/seo/dossiers/")).toBe("dossiers");
    expect(activeItemId(navItems(null), "/seo/dossiers")).toBe("dossiers");
    expect(navItems(null).find((i) => i.id === "dossiers")).toMatchObject({ href: "/seo/dossiers", section: "global", label: "Dossiers" });
  });
  it("Dossiers vient juste après Projets", () => {
    expect(navItems("abc").slice(1, 3).map((i) => i.id)).toEqual(["projets", "dossiers"]);
  });
  it("Superviseur : première entrée, hors site comme dans un site", () => {
    for (const items of [navItems(null), navItems("abc")]) {
      expect(items[0]).toMatchObject({ id: "superviseur", href: "/seo/superviseur", section: "global", label: "Pilotage", disabled: false });
    }
  });
  it("Superviseur : actif sur /seo/superviseur et ses sous-chemins, pas sur un segment voisin", () => {
    for (const items of [navItems(null), navItems("abc")]) {
      expect(activeItemId(items, "/seo/superviseur")).toBe("superviseur");
      expect(activeItemId(items, "/seo/superviseur/")).toBe("superviseur");
      expect(activeItemId(items, "/seo/superviseurs")).not.toBe("superviseur");
    }
  });
  it("hors site : chemins exacts", () => {
    const out = navItems(null);
    expect(activeItemId(out, "/seo")).toBe("projets");
    expect(activeItemId(out, "/seo/nouveau")).toBe("nouveau");
    expect(activeItemId(out, "/ailleurs")).toBeNull();
  });
});

describe("switchSitePath", () => {
  it("garde le reste du chemin", () => {
    expect(switchSitePath("/seo/abc/trafic", "xyz")).toBe("/seo/xyz/trafic");
    expect(switchSitePath("/seo/abc", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/abc/", "xyz")).toBe("/seo/xyz");
  });
  it("sans site dans le chemin, ouvre la vue d'ensemble", () => {
    expect(switchSitePath("/seo", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/nouveau", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/superviseur", "xyz")).toBe("/seo/xyz");
  });
  it("conserve les sous-chemins d'Audit", () => {
    expect(switchSitePath("/seo/abc/audit/problemes", "xyz")).toBe("/seo/xyz/audit/problemes");
    expect(switchSitePath("/seo/abc/audit/pages/p1", "xyz")).toBe("/seo/xyz/audit/pages/p1");
  });
  it("conserve les sous-chemins de Mots-clés et les onglets de Rédaction", () => {
    expect(switchSitePath("/seo/abc/mots-cles/idees", "xyz")).toBe("/seo/xyz/mots-cles/idees");
    expect(switchSitePath("/seo/abc/redaction", "xyz")).toBe("/seo/xyz/redaction");
    expect(switchSitePath("/seo/abc/redaction/fiche-site", "xyz")).toBe("/seo/xyz/redaction/fiche-site");
  });
  it("depuis un document de rédaction, retombe sur la liste du nouveau site", () => {
    expect(switchSitePath("/seo/abc/redaction/doc1", "xyz")).toBe("/seo/xyz/redaction");
    expect(switchSitePath("/seo/abc/redaction/doc1/", "a b")).toBe("/seo/a%20b/redaction");
  });
  it("conserve les chemins d'Alertes, d'Actions et de Rapports", () => {
    expect(switchSitePath("/seo/abc/alertes", "xyz")).toBe("/seo/xyz/alertes");
    expect(switchSitePath("/seo/abc/backlinks", "xyz")).toBe("/seo/xyz/backlinks");
    expect(switchSitePath("/seo/abc/visibilite-ia", "xyz")).toBe("/seo/xyz/visibilite-ia");
    expect(switchSitePath("/seo/abc/audit/donnees-structurees", "xyz")).toBe("/seo/xyz/audit/donnees-structurees");
    expect(switchSitePath("/seo/abc/alertes/sous", "xyz")).toBe("/seo/xyz/alertes/sous");
    expect(switchSitePath("/seo/abc/actions", "xyz")).toBe("/seo/xyz/actions");
    expect(switchSitePath("/seo/abc/actions/sous", "xyz")).toBe("/seo/xyz/actions/sous");
    expect(switchSitePath("/seo/abc/rapports", "xyz")).toBe("/seo/xyz/rapports");
  });
  it("depuis un rapport précis, retombe sur la liste des rapports du nouveau site", () => {
    expect(switchSitePath("/seo/abc/rapports/rep1", "xyz")).toBe("/seo/xyz/rapports");
    expect(switchSitePath("/seo/abc/rapports/rep1/", "a b")).toBe("/seo/a%20b/rapports");
  });
  it("encode l'identifiant", () => {
    expect(switchSitePath("/seo/abc/agent", "a b")).toBe("/seo/a%20b/agent");
  });
});

describe("Contenus", () => {
  it("entrée de site active, juste après Trafic organique, absente hors site, identifiant encodé", () => {
    const ids = navItems("abc").map((i) => i.id);
    expect(ids.indexOf("contenus")).toBe(ids.indexOf("trafic") + 1);
    expect(navItems("abc").find((i) => i.id === "contenus")).toMatchObject({ href: "/seo/abc/contenus", section: "site", disabled: false, label: "Contenus" });
    expect(navItems("a b").find((i) => i.id === "contenus")?.href).toBe("/seo/a%20b/contenus");
    expect(navItems(null).some((i) => i.id === "contenus")).toBe(false);
  });

  it("active sur /seo/<site>/contenus et ses sous-chemins, sans voler Trafic ni la vue d'ensemble", () => {
    const items = navItems("abc");
    expect(activeItemId(items, "/seo/abc/contenus")).toBe("contenus");
    expect(activeItemId(items, "/seo/abc/contenus/")).toBe("contenus");
    expect(activeItemId(items, "/seo/abc/contenus/autre")).toBe("contenus");
    expect(activeItemId(items, "/seo/abc/contenusx")).toBe("vue-ensemble");
    expect(activeItemId(items, "/seo/abc/trafic")).toBe("trafic");
  });

  it("Bing Webmaster : une entrée par site après Search Console, et le tableau de tous les sites en navigation globale", () => {
    const items = navItems("a b");
    expect(items.find((i) => i.id === "bing")).toMatchObject({ href: "/seo/a%20b/bing", section: "site", label: "Bing Webmaster" });
    expect(items.find((i) => i.id === "bing-tous")).toMatchObject({ href: "/seo/bing", section: "global" });
    expect(activeItemId(items, "/seo/a%20b/bing")).toBe("bing");
    expect(activeItemId(navItems(null), "/seo/bing")).toBe("bing-tous");
    // « /seo/bing » est une page globale : changer de site ouvre la vue d'ensemble du nouveau site.
    expect(switchSitePath("/seo/bing", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/abc/bing", "xyz")).toBe("/seo/xyz/bing");
  });
});
