import { describe, expect, it } from "vitest";
import { ApiError, NetworkError } from "@/lib/api-client";
import { failureMessage } from "./failure-message";

const message = failureMessage("La suppression de la tâche a échoué.");

describe("failureMessage", () => {
  it("nomme l'action et reprend le message du serveur", () => {
    expect(message(new ApiError(409, "Une relève est en cours"))).toBe("La suppression de la tâche a échoué. Une relève est en cours.");
    expect(message(new ApiError(404, "Tâche introuvable."))).toBe("La suppression de la tâche a échoué. Tâche introuvable.");
    expect(message(new NetworkError(new TypeError("x")))).toContain("La suppression de la tâche a échoué. Impossible de joindre le serveur.");
  });

  it("message technique ou absent : « Réessayez. »", () => {
    for (const error of [new ApiError(500, "Erreur 500"), new Error("boom"), undefined]) {
      expect(message(error)).toBe("La suppression de la tâche a échoué. Réessayez.");
    }
  });
});
