import { describe, expect, it } from "vitest";
import { createDemoBrandingApi } from "./branding-demo";

const base = { name: "Alliance", primaryColor: "#1D4ED8", accentColor: "#f59e0b" };
const PNG = "iVBORw0KGgoAAAAN";

describe("createDemoBrandingApi", () => {
  const now = new Date("2026-10-22T08:00:00Z");
  it("état initial par défaut, instances indépendantes", async () => {
    const a = createDemoBrandingApi({ now });
    const s = await a.getBranding();
    expect(a.demo).toBe(true);
    expect(s).toEqual({ branding: { name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", hasLogo: false, logoMime: null, updatedAt: null }, logoSrc: null });
    await a.saveBranding(base);
    expect((await createDemoBrandingApi({ now }).getBranding()).branding.name).toBe("");
  });
  it("enregistre, conserve puis retire le logo", async () => {
    const a = createDemoBrandingApi({ now });
    const s1 = await a.saveBranding({ ...base, logo: { mime: "image/png", data: PNG } });
    expect(s1.branding).toMatchObject({ name: "Alliance", primaryColor: "#1d4ed8", hasLogo: true, logoMime: "image/png", updatedAt: now.toISOString() });
    expect(s1.logoSrc).toBe(`data:image/png;base64,${PNG}`);
    const s2 = await a.saveBranding({ ...base, name: "Autre" });
    expect(s2.logoSrc).toBe(s1.logoSrc);
    expect(s2.branding.hasLogo).toBe(true);
    const s3 = await a.saveBranding({ ...base, logo: null });
    expect(s3).toMatchObject({ logoSrc: null, branding: { hasLogo: false, logoMime: null } });
  });
  it("refuse une mise à jour invalide avec un message français", async () => {
    const a = createDemoBrandingApi({ now });
    await expect(a.saveBranding({ ...base, primaryColor: "bleu" })).rejects.toMatchObject({ status: 400, message: "Couleur invalide (format #RRGGBB attendu)." });
    await expect(a.saveBranding({ ...base, logo: { mime: "image/png", data: "AAAA" } })).rejects.toMatchObject({ status: 400, message: "Le fichier n'est pas un PNG valide." });
  });
});
