import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_CONNECTED_TEXT, REFUSED_TEXT } from "@/components/seo/backlinks/hidden-message";
import { GOOGLE_KEY_REFUSED_TEXT, GOOGLE_KEY_UNREADABLE_TEXT, googleMessage } from "@/components/seo/search-console/google-message";
import { UMAMI_REFUSED_TEXT, UMAMI_UNREACHABLE_TEXT, umamiImportFailure, umamiMessage } from "./umami-message";

/** Messages recopiés de src/lib (umami.ts, gsc.ts, bing/client.ts, bing/sync.ts). */
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("messages Umami", () => {
  it("cache l'adresse et le nom du réglage", () => {
    expect(umamiMessage("Umami est injoignable (http://umami:3000). Vérifie qu'il tourne et que UMAMI_URL est correcte.")).toBe(UMAMI_UNREACHABLE_TEXT);
    expect(umamiMessage("Umami a refusé l'identifiant ou le mot de passe (UMAMI_USERNAME / UMAMI_PASSWORD).")).toBe(UMAMI_REFUSED_TEXT);
  });

  it("retire le chemin d'API et laisse passer les phrases lisibles", () => {
    expect(umamiMessage("Umami a répondu 500 (/api/websites/abc/stats).")).toBe("Umami a répondu 500.");
    expect(umamiMessage("Umami n'a pas renvoyé de jeton de connexion.")).toBe("Umami n'a pas renvoyé de jeton de connexion.");
  });
});

describe("échec de l'import depuis Umami", () => {
  it("dit l'action puis la cause, sans adresse, réglage ni tutoiement, quand Umami est injoignable", () => {
    // Texte de src/lib/umami.ts, avec une adresse d'exemple.
    const shown = umamiImportFailure("Umami est injoignable (http://umami:3000). Vérifie qu'il tourne et que UMAMI_URL est correcte.");
    expect(shown).toBe(`L'import depuis Umami a échoué : ${UMAMI_UNREACHABLE_TEXT}`);
    expect(shown).not.toMatch(/UMAMI_|\.env|http|Vérifie qu/);
  });

  it("laisse un message lisible inchangé et garde une phrase quand il n'y en a pas", () => {
    expect(umamiImportFailure("Umami n'a pas renvoyé de jeton de connexion.")).toBe("L'import depuis Umami a échoué : Umami n'a pas renvoyé de jeton de connexion.");
    expect(umamiImportFailure("")).toBe("L'import depuis Umami a échoué. Réessayez dans un instant.");
  });
});

describe("messages Google", () => {
  it("dit à qui s'adresser quand la clé pose problème", () => {
    expect(googleMessage("GSC_CREDENTIALS est illisible : collez la clé JSON du compte de service Google (ou son encodage base64).")).toBe(GOOGLE_KEY_UNREADABLE_TEXT);
    expect(
      googleMessage("Google a refusé la clé du compte de service (clé supprimée, illisible, ou horloge du serveur décalée). Créez une nouvelle clé JSON et mettez-la dans GSC_CREDENTIALS."),
    ).toBe(GOOGLE_KEY_REFUSED_TEXT);
  });

  it("garde tels quels les messages lisibles", () => {
    for (const message of [
      "Google refuse l'accès à cette propriété : dans Search Console, Paramètres → Utilisateurs et autorisations, ajoutez robot@exemple.iam.gserviceaccount.com (accès « Restreint » suffit).",
      "Google limite le nombre de requêtes : réessayez dans une minute.",
      "Google est injoignable depuis le serveur (réseau coupé ou délai dépassé).",
    ]) {
      expect(googleMessage(message)).toBe(message);
    }
  });
});

describe("messages Bing (info-bulle de la comparaison des sites)", () => {
  it("remplace les messages qui citent la clé", async () => {
    const { readableMessage } = await import("@/components/seo/backlinks/hidden-message");
    expect(readableMessage("bing", null, "Bing a refusé la clé d'API : vérifiez BING_WEBMASTER_API_KEY (Bing Webmaster Tools → Paramètres → Accès API ; une clé régénérée remplace l'ancienne).")).toBe(REFUSED_TEXT);
    expect(readableMessage("bing", 503, "La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY).")).toBe(NOT_CONNECTED_TEXT);
  });
});
