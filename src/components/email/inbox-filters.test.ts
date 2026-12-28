import { describe, expect, it } from "vitest";
import {
  canLoadMore,
  countActiveFilters,
  isSendShortcut,
  movedSelection,
  OPEN_DIALOG,
  priorityButtonLabel,
  selectionAfterArchive,
  SHORTCUT_IGNORE,
  shortcutBlocked,
} from "./inbox-filters";

describe("filtres de la boîte globale", () => {
  it("compte le statut et la priorité, chacun une fois", () => {
    expect(countActiveFilters("all", [])).toBe(0);
    expect(countActiveFilters("unread", [])).toBe(1);
    expect(countActiveFilters("unread", ["URGENT", "HIGH"])).toBe(2);
  });

  it("résume la priorité sur le bouton", () => {
    expect(priorityButtonLabel([])).toBe("Priorité : toutes");
    expect(priorityButtonLabel(["HIGH"])).toBe("Priorité : élevée");
    expect(priorityButtonLabel(["HIGH", "LOW"])).toBe("Priorité : 2 choisies");
  });
});

describe("sélection au clavier", () => {
  const ids = ["a", "b", "c"];

  it("avance et recule sans sortir de la liste", () => {
    expect(movedSelection(ids, null, 1)).toBe("a");
    expect(movedSelection(ids, null, -1)).toBe("c");
    expect(movedSelection(ids, "c", 1)).toBe("c");
    expect(movedSelection(ids, "b", -1)).toBe("a");
    expect(movedSelection([], null, 1)).toBeNull();
  });

  it("après archivage, ouvre le suivant, sinon le précédent", () => {
    expect(selectionAfterArchive(ids, "a")).toBe("b");
    expect(selectionAfterArchive(ids, "c")).toBe("b");
    expect(selectionAfterArchive(["a"], "a")).toBeNull();
    expect(selectionAfterArchive(ids, "z")).toBeNull();
  });
});

describe("raccourci d'envoi", () => {
  const ctrlEnter = { ctrlKey: true, metaKey: false, key: "Enter" };

  it("envoie depuis le formulaire, avec Ctrl ou Cmd", () => {
    expect(isSendShortcut(ctrlEnter, true, false)).toBe(true);
    expect(isSendShortcut({ ctrlKey: false, metaKey: true, key: "Enter" }, true, false)).toBe(true);
    expect(isSendShortcut({ ctrlKey: false, metaKey: false, key: "Enter" }, true, false)).toBe(false);
  });

  it("n'envoie jamais tant qu'un dialogue est ouvert ou que la frappe vient d'un portail", () => {
    expect(isSendShortcut(ctrlEnter, true, true)).toBe(false);
    expect(isSendShortcut(ctrlEnter, false, false)).toBe(false);
  });
});

describe("raccourcis globaux", () => {
  const target = (inside: boolean) => ({ closest: (s: string) => (inside && s === SHORTCUT_IGNORE ? {} : null) });
  const doc = (open: boolean) => ({ querySelector: (s: string) => (open && s === OPEN_DIALOG ? {} : null) });

  it("sont muets dès que le focus est dans le formulaire de réponse, boutons compris", () => {
    // Bouton du compositeur : seul l'ancêtre marqué le distingue d'un bouton ordinaire.
    const button = { closest: (s: string) => (s.split(", ").includes("[data-reply-composer]") ? {} : null) };
    expect(shortcutBlocked(button, doc(false))).toBe(true);
  });

  it("sont muets pendant une saisie ou avec un dialogue ouvert", () => {
    expect(shortcutBlocked(target(false), doc(false))).toBe(false);
    expect(shortcutBlocked(target(true), doc(false))).toBe(true);
    expect(shortcutBlocked(target(false), doc(true))).toBe(true);
  });
});

describe("page suivante", () => {
  it("ne se relance pas toute seule après un échec", () => {
    expect(canLoadMore(true, false, false)).toBe(true);
    expect(canLoadMore(true, false, true)).toBe(false);
    expect(canLoadMore(true, true, false)).toBe(false);
    expect(canLoadMore(false, false, false)).toBe(false);
  });
});
