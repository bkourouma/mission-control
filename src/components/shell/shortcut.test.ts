import { describe, expect, it } from "vitest";
import { isPaletteShortcut, shortcutBlocked } from "./shortcut";

const event = { key: "k", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false };

describe("raccourci de la recherche", () => {
  it("accepte Ctrl+K et Cmd+K seulement", () => {
    expect(isPaletteShortcut(event)).toBe(true);
    expect(isPaletteShortcut({ ...event, ctrlKey: false, metaKey: true, key: "K" })).toBe(true);
    expect(isPaletteShortcut({ ...event, ctrlKey: false })).toBe(false);
    expect(isPaletteShortcut({ ...event, shiftKey: true })).toBe(false);
    expect(isPaletteShortcut({ ...event, defaultPrevented: true })).toBe(false);
  });
});

describe("garde du raccourci", () => {
  it("bloque sous une autre fenêtre, mais laisse toujours refermer la palette", () => {
    expect(shortcutBlocked([])).toBe(false);
    expect(shortcutBlocked([{ isPalette: false }])).toBe(true);
    expect(shortcutBlocked([{ isPalette: true }])).toBe(false);
  });
});
