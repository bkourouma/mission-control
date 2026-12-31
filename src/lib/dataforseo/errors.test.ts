import { describe, expect, it } from "vitest";
import {
  DataForSeoApiError,
  describeApiErrorForLog,
  invalidFieldFromMessage,
  invalidParamMessage,
  sanitizeApiMessage,
  translateApiError,
} from "./errors";
import { labsLanguageSupport } from "./locations";
import { envelope, FAKE_LOGIN, makeClient, mockTransport } from "./test-helpers";

describe("sanitizeApiMessage", () => {
  it("garde le texte d'état utile, retire caractères de contrôle et espaces superflus", () => {
    expect(sanitizeApiMessage("  Invalid Field:\n 'location_code'.\u0000 ")).toBe("Invalid Field: 'location_code'.");
  });

  it("masque adresses électroniques, identifiants de tâche, jetons et identifiants d'URL", () => {
    const raw =
      "Error for client@exemple.ci task 11111111-aaaa-bbbb-cccc-000000000001 token Ab12Cd34Ef56Gh78Ij90Kl12Mn34 at https://user:secret@api.dataforseo.com/v3";
    const clean = sanitizeApiMessage(raw)!;
    expect(clean).not.toContain("client@exemple.ci");
    expect(clean).not.toContain("11111111-aaaa");
    expect(clean).not.toContain("Ab12Cd34Ef56Gh78Ij90Kl12Mn34");
    expect(clean).not.toContain("user:secret");
    expect(clean).toContain("[adresse masquée]");
    expect(clean).toContain("[identifiant masqué]");
    expect(clean).toContain("[jeton masqué]");
  });

  it("borne la longueur ; vide ou absent = null", () => {
    expect(sanitizeApiMessage("x".repeat(1000))!.length).toBeLessThanOrEqual(300);
    expect(sanitizeApiMessage("   ")).toBeNull();
    expect(sanitizeApiMessage(null)).toBeNull();
  });
});

describe("invalidFieldFromMessage", () => {
  it.each([
    ["Invalid Field: 'location_code'.", "location_code"],
    ["Invalid Field: 'target1'.", "target1"],
    ['invalid field: "limit" is out of range', "limit"],
    ["Unknown Fields in POST Data: targets, intersection_mode.", "targets"],
  ])("%s → %s", (message, field) => {
    expect(invalidFieldFromMessage(message)).toBe(field);
  });

  it("mot non cité : retenu seulement s'il est un champ connu", () => {
    expect(invalidFieldFromMessage("Invalid Field. Check your request")).toBeNull();
    expect(invalidFieldFromMessage("Invalid field - the value of limit is too big")).toBeNull();
    expect(invalidFieldFromMessage("Invalid Field: check the documentation")).toBeNull();
    expect(invalidFieldFromMessage("Invalid Field: target1")).toBe("target1");
    expect(invalidFieldFromMessage("Invalid field - limit")).toBe("limit");
    expect(invalidFieldFromMessage("Unknown Fields in POST Data: foo, bar.")).toBeNull();
    expect(invalidFieldFromMessage("Unknown Fields in POST Data: foo, 'bar_baz'.")).toBe("bar_baz");
  });

  it("l'écran garde la phrase générale quand le mot n'est pas un champ", () => {
    for (const message of ["Invalid Field. Check your request", "Invalid field - the value of limit is too big"]) {
      const err = translateApiError(null, 40501, message);
      expect(err.message).toBe(invalidParamMessage(null));
      expect(err.invalidField).toBeNull();
      expect(err.message).not.toMatch(/« (check|the) »/i);
    }
  });

  it("rien d'identifiable → null", () => {
    expect(invalidFieldFromMessage("Invalid Field.")).toBeNull();
    expect(invalidFieldFromMessage("Invalid Field")).toBeNull();
    expect(invalidFieldFromMessage("Internal Error.")).toBeNull();
    expect(invalidFieldFromMessage(null)).toBeNull();
  });
});

describe("translateApiError : paramètre refusé", () => {
  it("40501 avec champ connu : message français qui nomme le paramètre ; texte d'origine gardé nettoyé pour le journal", () => {
    const err = translateApiError(null, 40501, "Invalid Field: 'location_code'.");
    expect(err.code).toBe("invalid_param");
    expect(err.message).toBe("DataForSEO a refusé le paramètre « location_code » (lieu) de la requête.");
    expect(err.invalidField).toBe("location_code");
    expect(err.apiStatusMessage).toBe("Invalid Field: 'location_code'.");
    expect(describeApiErrorForLog(err)).toEqual({
      code: "invalid_param",
      httpStatus: null,
      apiCode: 40501,
      apiStatusMessage: "Invalid Field: 'location_code'.",
      invalidField: "location_code",
    });
  });

  it("40506 (champs inconnus) : le premier champ cité est nommé", () => {
    const err = translateApiError(null, 40506, "Unknown Fields in POST Data: targets, intersection_mode.");
    expect(err.code).toBe("invalid_param");
    expect(err.message).toContain("« targets » (domaines comparés)");
  });

  it("champ hors liste : nommé sans libellé ; champ inconnu : phrase générale inchangée", () => {
    expect(translateApiError(null, 40501, "Invalid Field: 'se_domain'.").message).toBe("DataForSEO a refusé le paramètre « se_domain » de la requête.");
    expect(translateApiError(null, 40501, "Invalid Field.").message).toBe(invalidParamMessage(null));
    expect(translateApiError(null, 40501).message).toBe("DataForSEO a refusé un paramètre de la requête (mot-clé, lieu, langue ou profondeur invalide).");
  });

  it("un texte d'état piégé ne passe jamais à l'écran", () => {
    const err = translateApiError(null, 40501, "Invalid Field: '<script>alert(1)</script>'.");
    expect(err.message).toBe(invalidParamMessage(null));
    expect(err.message).not.toContain("script");
  });

  it("40102 (No Search Results) : erreur typée no_results et non réessayable", () => {
    const err = translateApiError(200, 40102, "No Search Results.");
    expect(err.code).toBe("no_results");
    expect(err.retryable).toBe(false);
    expect(err.apiCode).toBe(40102);
    expect(err.message).toContain("aucun résultat");
  });

  it("dans le client : la tâche refusée garde code et texte d'état nettoyé, sans identifiant de connexion", async () => {
    const t = mockTransport(() =>
      envelope([{ id: "11111111-aaaa-bbbb-cccc-000000000001", status_code: 40501, status_message: `Invalid Field: 'target1'. (${FAKE_LOGIN}@mail.ci)`, cost: 0, result: null }]),
    );
    const { client, ledger } = makeClient(t);
    const err = await client.labs.rankedKeywords({ target: "a.com", locationCode: 2384, languageCode: "fr" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoApiError);
    const e = err as DataForSeoApiError;
    expect(e.code).toBe("invalid_param");
    expect(e.apiCode).toBe(40501);
    expect(e.invalidField).toBe("target1");
    expect(e.message).toBe("DataForSEO a refusé le paramètre « target1 » (premier domaine comparé) de la requête.");
    expect(e.apiStatusMessage).toContain("Invalid Field: 'target1'.");
    expect(e.apiStatusMessage).not.toContain(FAKE_LOGIN);
    expect(ledger.entries).toHaveLength(0);
  });
});

describe("labsLanguageSupport (liste publiée des lieux et langues de Labs)", () => {
  it("Côte d'Ivoire en français : couverte", () => {
    expect(labsLanguageSupport(2384, "fr")).toEqual({ status: "supported" });
    expect(labsLanguageSupport(2384, " FR ")).toEqual({ status: "supported" });
  });

  it("langue absente pour un lieu connu : non couverte, langues disponibles données", () => {
    expect(labsLanguageSupport(2788, "fr")).toEqual({ status: "unsupported", languages: ["ar"] });
    expect(labsLanguageSupport(2384, "en")).toEqual({ status: "unsupported", languages: ["fr"] });
  });

  it("lieu absent de la table : inconnu (l'appel est laissé à DataForSEO)", () => {
    expect(labsLanguageSupport(9999, "fr")).toEqual({ status: "unknown" });
  });
});
