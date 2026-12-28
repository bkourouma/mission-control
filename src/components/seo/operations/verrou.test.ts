import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "./parts";
import { OperationsScreen } from "./screen";
import { creerRegistre, verrouiller } from "./verrou";

// Pas de DOM de test : on remplace le dialogue pour récupérer les « onConfirm » réellement câblés.
type Dialogue = { title: string; onConfirm: () => unknown; onOpenChange?: (open: boolean) => void };
const dialogues = vi.hoisted(() => [] as Dialogue[]);
const erreurs = vi.hoisted(() => [] as string[]);
const infos = vi.hoisted(() => [] as string[]);
const inspections = vi.hoisted(() => [] as ((event: unknown) => unknown)[]);
vi.mock("@/components/ui/confirm-dialog", () => ({
  ConfirmDialog: (props: Dialogue) => {
    dialogues.push(props);
    return null;
  },
}));

vi.mock("./indexation", async (original) => {
  const reel = await original<typeof import("./indexation")>();
  return {
    ...reel,
    IndexationSection: (props: Parameters<typeof reel.IndexationSection>[0]) => {
      inspections.push(props.onInspect as (event: unknown) => unknown);
      return reel.IndexationSection(props);
    },
  };
});
vi.mock("sonner", () => ({ toast: { error: (m: string) => erreurs.push(m), success: () => {}, info: (m: string) => infos.push(m) } }));

beforeEach(() => {
  dialogues.length = 0;
  erreurs.length = 0;
  infos.length = 0;
  inspections.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("verrouiller", () => {
  it("un double déclenchement n'exécute l'action qu'une fois, puis le verrou se libère", async () => {
    const enCours = new Map<string, Promise<unknown>>();
    let terminer = () => {};
    const action = vi.fn(() => new Promise<void>((resolve) => (terminer = resolve)));
    const premier = verrouiller(enCours, "a", action);
    expect(verrouiller(enCours, "a", action)).toBe(premier);
    expect(action).toHaveBeenCalledTimes(1);
    terminer();
    await premier;
    void verrouiller(enCours, "a", action);
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("un échec libère aussi le verrou et reste visible de l'appelant", async () => {
    const enCours = new Map<string, Promise<unknown>>();
    await expect(verrouiller(enCours, "a", () => Promise.reject(new Error("refus")))).rejects.toThrow("refus");
    expect(enCours.size).toBe(0);
  });

  it("une exception immédiate libère aussi le verrou", async () => {
    const enCours = new Map<string, Promise<unknown>>();
    const action = () => {
      throw new Error("avant l'envoi");
    };
    await expect(verrouiller(enCours, "a", action)).rejects.toThrow("avant l'envoi");
    expect(enCours.size).toBe(0);
  });
});

describe("ConfirmButton", () => {
  const bouton = (onConfirm: () => unknown) => {
    renderToStaticMarkup(createElement(ConfirmButton, { label: "Activer", title: "t", description: "d", onConfirm }));
    return dialogues[0];
  };
  const laisserFinir = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("ne rend aucune promesse au dialogue : une requête sans réponse ne le laisse jamais sans issue", () => {
    const dialogue = bouton(() => new Promise(() => {}));
    dialogue.onOpenChange?.(true);
    expect(dialogue.onConfirm()).toBeUndefined();
  });

  it("deux déclenchements dans la même tâche (deux clics, ou clic puis Entrée) n'émettent qu'un appel", () => {
    const onConfirm = vi.fn(() => new Promise(() => {}));
    const dialogue = bouton(onConfirm);
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    dialogue.onConfirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("un clic pendant la fermeture animée n'envoie rien, même si la réponse est déjà arrivée", async () => {
    const onConfirm = vi.fn(async () => {});
    const dialogue = bouton(onConfirm);
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    dialogue.onOpenChange?.(false);
    dialogue.onConfirm();
    await laisserFinir(); // la réponse est là, le verrou de la requête est libéré
    dialogue.onConfirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("rouvrir la confirmation permet un nouvel envoi, mais pas tant que le précédent est sans réponse", async () => {
    let terminer = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (terminer = resolve)));
    const dialogue = bouton(onConfirm);
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    terminer();
    await laisserFinir();
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("un échec inattendu est signalé et n'empêche pas de recommencer", async () => {
    const onConfirm = vi.fn(() => {
      throw new Error("Action refusée.");
    });
    const dialogue = bouton(onConfirm);
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    await laisserFinir();
    expect(erreurs).toEqual(["Action refusée."]);
    dialogue.onOpenChange?.(true);
    dialogue.onConfirm();
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});

const donnees = {
  site: { id: "s1", name: "Site", domain: "exemple.fr" },
  readiness: null,
  capabilities: [], facts: [], goals: [], robots: [], indexationCoverage: [], businessSources: [], editorialPlans: [],
  documents: [{ id: "d1", title: "Brouillon", wpStatus: "draft" }],
  publications: [{ id: "p1", postId: 7, status: "VERIFIED", error: null }],
  policy: { active: false, paused: false, mergeActive: false, inactiveReason: null },
  pageWatch: { total: 0, claimedToday: 0, dailyLimit: 10, pages: [] },
  diagnostics: [], collections: [], schedules: [], evidence: [], outcomes: [], deployments: [], sources: [],
  metrics: { costPerVerifiedActionUsd: null, measurementNote: "Note." },
} as never;

describe("creerRegistre", () => {
  it.each([
    ["succès", () => Promise.resolve()],
    ["échec", () => Promise.reject(new Error("refus"))],
    ["exception immédiate", () => { throw new Error("avant l'envoi"); }],
  ])("%s : la demande sort de la liste et sa fin est annoncée", async (_nom, action) => {
    const registre = creerRegistre();
    const requete = { site: "s", bouton: "b", ecran: {} };
    const fins = vi.fn();
    registre.surFin(fins);
    const promesse = registre.lancer(requete, "k", action);
    expect(registre.contient("s", "k")).toBe(true);
    await promesse.catch(() => {});
    expect(registre.liste()).toEqual([]);
    expect(registre.contient("s", "k")).toBe(false);
    expect(fins).toHaveBeenCalledExactlyOnceWith(requete);
  });
});

describe("OperationsScreen : écran quitté puis rouvert pendant une demande", () => {
  const ouvrir = (id: string) => {
    dialogues.length = 0;
    inspections.length = 0;
    return renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id, name: "Site" }], initialSiteId: id, initialData: donnees })).replace(/&#x27;/g, "'");
  };
  const bouton = (html: string, libelle: string) => (html.match(/<button[^>]*>.*?<\/button>/g) ?? []).find((b) => b.includes(libelle)) ?? "";
  const laisserFinir = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("le bouton est montré en attente, rien ne repart, puis il se libère à la réponse", async () => {
    let repondre: (reponse: unknown) => void = () => {};
    const fetch = vi.fn(() => new Promise((resolve) => (repondre = resolve)));
    vi.stubGlobal("fetch", fetch);
    const evenement = { preventDefault: () => {}, currentTarget: undefined };

    expect(bouton(ouvrir("s2"), "Demander l’inspection")).not.toContain("aria-busy");
    void inspections[0](evenement);
    expect(fetch).toHaveBeenCalledTimes(1);

    const rouvert = ouvrir("s2"); // nouvelle ouverture : aucun état du composant précédent
    expect(bouton(rouvert, "Demander l’inspection")).toContain('aria-busy="true"');
    expect(rouvert).toContain("Demande déjà envoyée, en attente de la réponse…");
    void inspections[0](evenement);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(infos).toEqual(["Demande déjà envoyée, en attente de la réponse…"]);
    // Un autre site n'est pas concerné.
    expect(bouton(ouvrir("s3"), "Demander l’inspection")).not.toMatch(/aria-busy| disabled=/);

    repondre({ ok: true, json: async () => ({}) });
    await laisserFinir();
    const libre = ouvrir("s2");
    expect(bouton(libre, "Demander l’inspection")).not.toMatch(/aria-busy| disabled=/);
    expect(libre).not.toContain("Demande déjà envoyée");
  });
});

describe("OperationsScreen : chaque confirmation", () => {
  it("se ferme sans attendre la réponse et n'émet qu'un appel sur double clic", () => {
    const fetch = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetch);
    renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id: "s1", name: "Site" }], initialData: donnees }));
    // Préparation, publier, revenir au brouillon, trois capacités, recherche des sources.
    expect(dialogues).toHaveLength(7);
    for (const dialogue of dialogues) {
      fetch.mockClear();
      dialogue.onOpenChange?.(true);
      expect(dialogue.onConfirm(), dialogue.title).toBeUndefined();
      dialogue.onConfirm();
      expect(fetch, dialogue.title).toHaveBeenCalledTimes(1);
    }
  });
});
