import { describe, expect, it } from "vitest";
import { MAX_LOGO_BYTES } from "@/lib/seo/reports/types";
import type { BrandingState } from "./api-types";
import {
  buildUpdate,
  colorError,
  formFromState,
  hasChanged,
  logoFromDataUrl,
  normalizeColorInput,
  parseDataUrl,
  previewColor,
  shownLogoSrc,
  validateForm,
  validateLogoFile,
} from "./branding-logic";

const PNG = "iVBORw0KGgoAAAAN";
const state = (over: Partial<BrandingState["branding"]> = {}, logoSrc: string | null = null): BrandingState => ({
  branding: { name: "Alliance", primaryColor: "#1d4ed8", accentColor: "#f59e0b", hasLogo: logoSrc !== null, logoMime: logoSrc ? "image/png" : null, updatedAt: null, ...over },
  logoSrc,
});

describe("validateLogoFile", () => {
  it("refuse la taille avant le type", () => {
    expect(validateLogoFile({ name: "a.gif", size: MAX_LOGO_BYTES + 1, type: "image/gif" })).toBe("L'image dépasse 300 Ko.");
  });
  it("refuse un type non pris en charge", () => {
    expect(validateLogoFile({ name: "a.gif", size: 10, type: "image/gif" })).toBe("Format d'image non pris en charge (PNG, JPEG ou SVG).");
  });
  it("accepte les trois formats, et déduit le type de l'extension s'il manque", () => {
    expect(validateLogoFile({ name: "a.png", size: MAX_LOGO_BYTES, type: "image/png" })).toBeNull();
    expect(validateLogoFile({ name: "a.SVG", size: 10, type: "" })).toBeNull();
    expect(validateLogoFile({ name: "a", size: 10, type: "" })).not.toBeNull();
  });
});

describe("data URL", () => {
  it("extrait la partie base64", () => {
    expect(parseDataUrl(`data:image/png;base64,${PNG}`)).toEqual({ mime: "image/png", data: PNG });
    expect(parseDataUrl("data:image/png,abc")).toBeNull();
    expect(parseDataUrl("texte")).toBeNull();
  });
  it("contrôle le contenu", () => {
    expect(logoFromDataUrl(`data:image/png;base64,${PNG}`, "image/png").change).toEqual({ kind: "new", mime: "image/png", data: PNG });
    expect(logoFromDataUrl(`data:image/png;base64,${PNG}`, "image/jpeg").error).toBe("Le fichier n'est pas un JPEG valide.");
    expect(logoFromDataUrl("nope", "image/png").error).toBe("Le contenu de l'image est illisible.");
  });
});

describe("couleurs", () => {
  it("normalise et valide", () => {
    expect(normalizeColorInput(" 1D4ED8 ")).toBe("#1D4ED8");
    expect(colorError("#1D4ED8")).toBeNull();
    expect(colorError("#12345")).toBe("Couleur invalide (format #RRGGBB attendu).");
    expect(colorError("rouge")).toBe("Couleur invalide (format #RRGGBB attendu).");
    expect(previewColor("#ABCDEF", "#000000")).toBe("#abcdef");
    expect(previewColor("zz", "#000000")).toBe("#000000");
  });
});

describe("mise à jour", () => {
  const s = state();
  it("logo absent / objet / null", () => {
    const f = formFromState(s);
    expect(buildUpdate(f)).toEqual({ name: "Alliance", primaryColor: "#1d4ed8", accentColor: "#f59e0b" });
    expect("logo" in buildUpdate(f)).toBe(false);
    expect(buildUpdate({ ...f, logo: { kind: "new", mime: "image/png", data: PNG } }).logo).toEqual({ mime: "image/png", data: PNG });
    expect(buildUpdate({ ...f, logo: { kind: "remove" } }).logo).toBeNull();
  });
  it("détecte le changement", () => {
    const f = formFromState(s);
    expect(hasChanged(f, s)).toBe(false);
    expect(hasChanged({ ...f, primaryColor: "#1D4ED8" }, s)).toBe(false);
    expect(hasChanged({ ...f, name: "Autre" }, s)).toBe(true);
    expect(hasChanged({ ...f, logo: { kind: "remove" } }, s)).toBe(false);
    expect(hasChanged({ ...f, logo: { kind: "remove" } }, state({}, "data:x"))).toBe(true);
    expect(hasChanged({ ...f, logo: { kind: "new", mime: "image/png", data: PNG } }, s)).toBe(true);
  });
  it("valide le formulaire et choisit l'aperçu", () => {
    const f = formFromState(s);
    expect(validateForm(f)).toBeNull();
    expect(validateForm({ ...f, accentColor: "#12" })).toBe("Couleur invalide (format #RRGGBB attendu).");
    expect(validateForm({ ...f, name: "x".repeat(81) })).toContain("trop long");
    const withLogo = state({}, "data:image/png;base64,AAAA");
    expect(shownLogoSrc(formFromState(withLogo), withLogo)).toBe("data:image/png;base64,AAAA");
    expect(shownLogoSrc({ ...f, logo: { kind: "remove" } }, withLogo)).toBeNull();
    expect(shownLogoSrc({ ...f, logo: { kind: "new", mime: "image/png", data: PNG } }, s)).toBe(`data:image/png;base64,${PNG}`);
  });
});
