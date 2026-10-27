import { describe, expect, it, vi } from "vitest";
import { applyResultOutcome, runApply, runMarkDone } from "./inbox-actions";
import type { ApplyResultDto, RecommendationDto } from "./types";

const rec = { id: "r1", title: "Créer la fiche Google", kind: "CODE" } as Pick<RecommendationDto, "id" | "title" | "kind">;
const apiError = (status: number, message: string, code?: string) => Object.assign(new Error(message), { name: "ApiError", status, errorCode: code });
const withError = (lastError: string | null) => ({ lastError }) as RecommendationDto;
const failWith = (status: number, message: string, code?: string) => async () => {
  throw apiError(status, message, code);
};

describe("appliquer : lecture de la réponse", () => {
  it("FAILED : message d'erreur avec la cause, masquée si elle contient un secret", async () => {
    const apply = vi.fn().mockResolvedValue({ ok: true, status: "FAILED", recommendation: withError("échec avec token=abcdef123456789") } satisfies ApplyResultDto);
    const out = await runApply(rec, apply);
    expect(apply).toHaveBeenCalledWith("r1");
    expect(out.tone).toBe("error");
    expect(out.thrown).toBe(false);
    expect(out.text).toContain("l'application a échoué");
    expect(out.text).toContain("Réessayer");
    expect(out.text).toContain("échec avec token=[masqué]");
    expect(out.text).not.toContain("abcdef123456789");
  });
  it("DONE : terminée", async () => {
    const out = await runApply(rec, async () => ({ ok: true, status: "DONE" }));
    expect(out).toEqual({ tone: "ok", text: "« Créer la fiche Google » : l'application est terminée.", thrown: false });
  });
  it("IN_PROGRESS et PR_OPEN : en cours", async () => {
    for (const status of ["IN_PROGRESS", "PR_OPEN"] as const) {
      const out = await runApply(rec, async () => ({ ok: true, status }));
      expect(out.tone).toBe("ok");
      expect(out.text).toContain("en cours");
    }
  });
  it("action manuelle en cours : renvoie vers le détail puis « Marquer comme fait »", () => {
    const out = applyResultOutcome({ ...rec, kind: "EXTERNAL_MANUAL" }, { ok: true, status: "IN_PROGRESS" });
    expect(out.text).toMatch(/ouvrez le détail.*Marquer comme fait/);
  });
});

describe("appliquer : erreurs du serveur", () => {
  it("422 : message du serveur, appel en échec (le dialogue reste ouvert, la liste est rechargée par l'écran)", async () => {
    const out = await runApply(rec, failWith(422, "Le dépôt du site n'est pas configuré.", "PREREQUIS_MANQUANT"));
    expect(out.tone).toBe("error");
    expect(out.thrown).toBe(true);
    expect(out.text).toContain("Le dépôt du site n'est pas configuré.");
  });
  it("plafond atteint : précise que la recommandation reste Approuvée", async () => {
    const out = await runApply(rec, failWith(422, "Plafond mensuel atteint.", "PLAFOND_ATTEINT"));
    expect(out.thrown).toBe(true);
    expect(out.text).toContain("reste « Approuvée »");
    expect(out.text).toContain("relancer plus tard");
  });
  it("409 déjà en cours et 404 introuvable", async () => {
    expect((await runApply(rec, failWith(409, "Une exécution est déjà en cours.", "DEJA_EN_COURS"))).text).toContain("Une exécution est déjà en cours.");
    expect((await runApply(rec, failWith(404, "Recommandation introuvable.", "INTROUVABLE"))).text).toBe("Recommandation introuvable.");
  });
});

describe("marquer comme fait", () => {
  it("succès : message et appel avec l'identifiant", async () => {
    const markDone = vi.fn().mockResolvedValue({ ok: true });
    const out = await runMarkDone(rec, markDone);
    expect(markDone).toHaveBeenCalledWith("r1");
    expect(out).toEqual({ tone: "ok", text: "« Créer la fiche Google » : marquée comme faite.", thrown: false });
  });
  it("409 : message du serveur", async () => {
    const out = await runMarkDone(rec, failWith(409, "Une exécution est en cours : attendez sa fin.", "DEJA_EN_COURS"));
    expect(out.tone).toBe("error");
    expect(out.thrown).toBe(true);
    expect(out.text).toContain("Une exécution est en cours : attendez sa fin.");
  });
  it("échec sans message : texte de repli précis", async () => {
    const out = await runMarkDone(rec, failWith(500, "Erreur 500"));
    expect(out.text).toBe("La recommandation n'a pas pu être marquée comme faite.");
  });
});
