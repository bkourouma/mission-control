import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FIXTURE_SETTINGS_DEFAULT, FIXTURE_SETTINGS_FULL, FIXTURE_SETTINGS_WEEKLY, FIXTURE_SETTINGS_WITH_CREDENTIALS } from "./fixtures-settings";
import { AuditSettingsForm } from "./settings-form";
import type { AuditSettingsDto } from "@/lib/seo/audit/types-settings";

const rendre = (initial: AuditSettingsDto, archived = false) => renderToStaticMarkup(createElement(AuditSettingsForm, { siteId: "site-1", initial, archived }));

describe("AuditSettingsForm (rendu statique)", () => {
  it("affiche l'heure d'Abidjan et l'explication de l'échelonnement", () => {
    const html = rendre(FIXTURE_SETTINGS_DEFAULT);
    expect(html).toContain("02:00 (heure d&#x27;Abidjan, UTC)");
    expect(html).toContain("59 minutes plus tard");
    expect(html).toContain("pour ce site");
  });

  it("masque l'heure à la demande et affiche le jour en hebdomadaire", () => {
    expect(rendre({ ...FIXTURE_SETTINGS_DEFAULT, frequency: "MANUAL" })).not.toContain("audit-heure");
    expect(rendre(FIXTURE_SETTINGS_DEFAULT)).not.toContain("audit-jour");
    const hebdo = rendre(FIXTURE_SETTINGS_WEEKLY);
    expect(hebdo).toContain("audit-jour");
    expect(hebdo).toContain("04:30");
  });

  it("n'avertit pas par défaut, avertit pour le rendu JavaScript et robots.txt", () => {
    const defaut = rendre(FIXTURE_SETTINGS_DEFAULT);
    expect(defaut).not.toContain("ouvre un navigateur");
    expect(defaut).not.toContain("Ne désactivez ce respect");
    const plein = rendre(FIXTURE_SETTINGS_FULL);
    expect(plein).toContain("Le rendu JavaScript ouvre un navigateur : il consomme beaucoup de mémoire et ralentit l&#x27;audit.");
    expect(plein).toContain("Ne désactivez ce respect que pour vos propres sites.");
  });

  it("affiche « Identifiants configurés » sans champ ni valeur de mot de passe", () => {
    const html = rendre(FIXTURE_SETTINGS_WITH_CREDENTIALS);
    expect(html).toContain("Identifiants configurés");
    expect(html).toContain("Remplacer");
    expect(html).toContain("Effacer");
    expect(html).not.toContain('type="password"');
    expect(html).not.toMatch(/audit-cred-(user|password)/);
  });

  it("propose les champs d'identifiants vides quand il n'y en a pas", () => {
    const html = rendre(FIXTURE_SETTINGS_DEFAULT);
    expect(html).not.toContain("Identifiants configurés");
    expect(html).toContain('type="password"');
    expect(html).toMatch(/id="audit-cred-password"[^>]*autoComplete="off"/);
  });

  it("désactive Enregistrer sans modification et garde l'aide des pages de vitesse", () => {
    const html = rendre(FIXTURE_SETTINGS_DEFAULT);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
    expect(html).toContain("Rétablir les valeurs par défaut");
    expect(html).toContain("Laissez vide pour mesurer l&#x27;accueil et vos 20 pages les plus visitées.");
  });

  it("indique la lecture seule d'un site archivé", () => {
    const html = rendre(FIXTURE_SETTINGS_DEFAULT, true);
    expect(html).toContain("Ce site est archivé");
    expect(html).not.toContain("Aucune modification à enregistrer");
  });

  it("rappelle que les adresses doivent appartenir au domaine du site (liste d'adresses et pages de vitesse)", () => {
    const rappel = "Les adresses doivent appartenir au domaine du site.";
    expect(rendre(FIXTURE_SETTINGS_FULL).split(rappel).length - 1).toBe(2);
    expect(rendre(FIXTURE_SETTINGS_DEFAULT).split(rappel).length - 1).toBe(1);
  });
});
