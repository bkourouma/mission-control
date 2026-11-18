import { describe, expect, it } from "vitest";
import { NO_CHANGE_PREFIX, NO_CHANGE_UNCONFIRMED_PREFIX } from "../types";
import {
  classifyFailure,
  describeRunFailure,
  genericErrorSubtype,
  hasNoChangeMarker,
  huskyMessage,
  isTransientLog,
  MAX_AUTO_RETRIES,
  noChangeMessage,
  RETRY_DELAYS_MS,
  RETRY_PENDING_PREFIX,
  retriesExhaustedMessage,
  retryDelayMs,
  retryScheduledLine,
  TRANSIENT_LOG_PREFIX,
} from "./echecs";

const FAKE_TOKEN = "ghp_" + "a1B2c3D4e5".repeat(3) + "Zz9Yy8";

describe("genericErrorSubtype", () => {
  it("lit le sous-type du message générique du relais", () => {
    expect(genericErrorSubtype("Claude a terminé en erreur (success)")).toBe("success");
    expect(genericErrorSubtype("Claude a terminé en erreur (error_max_turns)")).toBe("error_max_turns");
    expect(genericErrorSubtype("Claude a terminé en erreur ()")).toBe("erreur");
  });
  it("renvoie null pour un autre message ou une absence de message", () => {
    expect(genericErrorSubtype("build cassé")).toBeNull();
    expect(genericErrorSubtype(null)).toBeNull();
    expect(genericErrorSubtype(undefined)).toBeNull();
  });
});

describe("describeRunFailure", () => {
  const generic = "Claude a terminé en erreur (success)";

  it("« (success) » avec résumé : affiche le résumé, jamais « (success) » seul", () => {
    const c = describeRunFailure({ error: generic, summary: "API Error: 529 overloaded", lastErrorEvent: null });
    expect(c).toContain("API Error: 529 overloaded");
    expect(c).not.toContain("(success)");
  });

  it("« (success) » sans résumé mais avec un événement d'erreur : affiche l'événement", () => {
    const c = describeRunFailure({ error: generic, summary: null, lastErrorEvent: "bash: git push : failed to push some refs" });
    expect(c).toContain("failed to push some refs");
    expect(c).not.toContain("(success)");
  });

  it("« (success) » sans rien : texte explicite sans « (success) »", () => {
    const c = describeRunFailure({ error: generic, summary: "  ", lastErrorEvent: undefined });
    expect(c).toContain("sans en donner la cause");
    expect(c).not.toContain("(success)");
  });

  it("error_max_turns : explication dédiée, avec le dernier message de Claude s'il existe", () => {
    expect(describeRunFailure({ error: "Claude a terminé en erreur (error_max_turns)", summary: null })).toContain("nombre maximal d'étapes");
    const c = describeRunFailure({ error: "Claude a terminé en erreur (error_max_turns)", summary: "J'ai presque fini" });
    expect(c).toContain("Dernier message de Claude : J'ai presque fini");
  });

  it("autre sous-type inconnu sans cause : le sous-type est cité", () => {
    expect(describeRunFailure({ error: "Claude a terminé en erreur (bizarre)", summary: null })).toContain("(bizarre)");
  });

  it("message non générique : conservé tel quel", () => {
    expect(describeRunFailure({ error: "build cassé", summary: "autre chose", lastErrorEvent: "x" })).toBe("build cassé");
  });

  it("sans erreur : résumé, puis événement, puis cause inconnue", () => {
    expect(describeRunFailure({ error: null, summary: "résumé", lastErrorEvent: "evt" })).toBe("résumé");
    expect(describeRunFailure({ error: null, summary: null, lastErrorEvent: "evt" })).toBe("evt");
    expect(describeRunFailure({ error: null, summary: null })).toBe("cause inconnue");
  });

  it("masque les secrets", () => {
    const c = describeRunFailure({ error: `push refusé avec ${FAKE_TOKEN}`, summary: null });
    expect(c).not.toContain(FAKE_TOKEN);
    expect(c).toContain("[masqué]");
  });

  it("borne la longueur", () => {
    const c = describeRunFailure({ error: "x".repeat(5000), summary: null });
    expect(c.length).toBeLessThanOrEqual(600);
    expect(c.endsWith("…")).toBe(true);
  });
});

describe("classifyFailure", () => {
  it.each([
    ["HTTP 502 Bad Gateway", "TRANSIENT"],
    ["error: 502", "TRANSIENT"],
    ["GraphQL: Something went wrong while executing your query", "TRANSIENT"],
    ["API Error: 529 overloaded", "TRANSIENT"],
    ["! [rejected] main -> main (fetch first)", "TRANSIENT"],
    ["error: cannot lock ref 'refs/heads/claude/issue-3'", "TRANSIENT"],
    ["! [rejected] (non-fast-forward)", "TRANSIENT"],
    ["husky - pre-commit hook exited with code 1 (error)", "HUSKY"],
    ["lint-staged a échoué", "HUSKY"],
    ["remote: error: GH006: protected branch hook declined", "DEFINITIVE"],
    ["remote: error: GH013: Repository rule violations found", "DEFINITIVE"],
    ["remote: Refusing to allow an OAuth App to create or update workflow without workflow scope", "DEFINITIVE"],
    ["remote: error: pre-receive hook declined", "DEFINITIVE"],
    ["! [remote rejected] claude/issue-3 -> claude/issue-3 (some reason)", "DEFINITIVE"],
    ["error: failed to push some refs to 'origin'", "DEFINITIVE"],
    ["git push refusé", "DEFINITIVE"],
    ["build cassé", "DEFINITIVE"],
    ["Credit balance is too low", "DEFINITIVE"],
  ] as const)("%s -> %s", (cause, expected) => {
    expect(classifyFailure({ error: cause })).toBe(expected);
  });

  it("husky l'emporte sur un mot passager", () => {
    expect(classifyFailure({ error: "husky pre-commit hook failed, try again" })).toBe("HUSKY");
  });

  it("lit aussi la dernière erreur d'événement", () => {
    expect(classifyFailure({ error: "Claude a terminé en erreur (success)", lastErrorEvent: "Erreur : HTTP 502 Bad Gateway" })).toBe("TRANSIENT");
    expect(classifyFailure({ error: null, lastErrorEvent: "husky - pre-commit hook exited with code 1" })).toBe("HUSKY");
  });

  it("ignore le résumé libre de Claude : il n'est même pas pris en entrée", () => {
    // « (success) » sans cause dans l'erreur ni les événements : définitif, même si Claude a cité « 502 » dans son texte.
    expect(classifyFailure({ error: "Claude a terminé en erreur (success)" })).toBe("DEFINITIVE");
  });

  it.each(["error_max_turns", "error_max_budget_usd", "error_during_execution"])("sous-type %s : toujours définitif", (subtype) => {
    expect(classifyFailure({ error: `Claude a terminé en erreur (${subtype})`, lastErrorEvent: "HTTP 502 Bad Gateway" })).toBe("DEFINITIVE");
  });
});

describe("isTransientLog", () => {
  it("reconnaît la ligne avec ou sans horodatage, et rien d'autre", () => {
    expect(isTransientLog(`${TRANSIENT_LOG_PREFIX} (reprise automatique 1/2 prévue) : 502`)).toBe(true);
    expect(isTransientLog(`2026-11-18T10:00:00.000Z ${TRANSIENT_LOG_PREFIX} persistant : x`)).toBe(true);
    expect(isTransientLog(`Application demandée
2026-11-18T10:00:00Z ${TRANSIENT_LOG_PREFIX} : x`)).toBe(true);
    expect(isTransientLog("Le run Claude a échoué : Échec passager dans le texte")).toBe(false);
    expect(isTransientLog(null)).toBe(false);
  });
});

describe("huskyMessage", () => {
  it("explique le refus et cite la cause", () => {
    const m = huskyMessage("husky - pre-commit hook exited with code 1");
    expect(m).toContain("husky");
    expect(m).toContain("pre-commit hook exited with code 1");
    expect(m).toContain("Corrigez");
  });
});

describe("reprises automatiques", () => {
  it("retryDelayMs : délai borné aux valeurs prévues", () => {
    expect(retryDelayMs(1)).toBe(RETRY_DELAYS_MS[0]);
    expect(retryDelayMs(2)).toBe(RETRY_DELAYS_MS[1]);
    expect(retryDelayMs(3)).toBe(RETRY_DELAYS_MS[1]);
    expect(retryDelayMs(0)).toBe(RETRY_DELAYS_MS[0]);
  });

  it("retryScheduledLine : journal et message avec les bons préfixes et l'heure de reprise", () => {
    const now = new Date("2026-11-18T10:00:00Z");
    const { log, lastError } = retryScheduledLine(1, "HTTP 502", now);
    expect(log.startsWith(TRANSIENT_LOG_PREFIX)).toBe(true);
    expect(log).toContain(`1/${MAX_AUTO_RETRIES}`);
    expect(log).toContain("HTTP 502");
    expect(lastError.startsWith(RETRY_PENDING_PREFIX)).toBe(true);
    expect(lastError).toContain("vers 10:10 UTC");
    expect(retryScheduledLine(2, "HTTP 502", now).lastError).toContain("vers 10:45 UTC");
  });

  it("retriesExhaustedMessage : commence par le préfixe du journal et cite la cause", () => {
    const m = retriesExhaustedMessage("HTTP 502");
    expect(m.startsWith(TRANSIENT_LOG_PREFIX)).toBe(true);
    expect(m).toContain("HTTP 502");
    expect(m).toContain(String(MAX_AUTO_RETRIES));
  });
});

describe("noChangeMessage", () => {
  it("avec le marqueur « RIEN À MODIFIER : » : préfixe confirmé, marqueur retiré", () => {
    expect(noChangeMessage("RIEN À MODIFIER : la balise existe déjà")).toBe(`${NO_CHANGE_PREFIX} : la balise existe déjà`);
    expect(noChangeMessage("rien a modifier - déjà fait")).toBe(`${NO_CHANGE_PREFIX} : déjà fait`);
    expect(hasNoChangeMarker("RIEN À MODIFIER : x")).toBe(true);
  });
  it("sans marqueur : préfixe distinct (sans garde de réouverture), résumé conservé", () => {
    const m = noChangeMessage("Le titre est déjà correct.");
    expect(m).toBe(`${NO_CHANGE_UNCONFIRMED_PREFIX} : Le titre est déjà correct.`);
    expect(m.startsWith(NO_CHANGE_PREFIX)).toBe(false);
    expect(hasNoChangeMarker("Le titre est déjà correct.")).toBe(false);
  });
  it("texte par défaut sans résumé", () => {
    for (const s of [null, undefined, "", "  "]) {
      const m = noChangeMessage(s);
      expect(m.startsWith(`${NO_CHANGE_UNCONFIRMED_PREFIX} : `)).toBe(true);
      expect(m).toContain("n'a pas donné de motif");
    }
    expect(noChangeMessage("RIEN À MODIFIER :").startsWith(`${NO_CHANGE_PREFIX} : `)).toBe(true);
  });
  it("masque les secrets", () => {
    expect(noChangeMessage(`clé ${FAKE_TOKEN}`)).not.toContain(FAKE_TOKEN);
  });
});
