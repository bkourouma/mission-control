import { describe, expect, it } from "vitest";
import { parseRankSettingsInput, withRankSettings } from "@/lib/seo/rank-settings";

describe("parseRankSettingsInput", () => {
  it("sans paramètre : défauts (rien de résolu)", () => {
    expect(parseRankSettingsInput(new URLSearchParams(""))).toEqual({ device: null, locationCode: null, period: { key: "28d", compare: true }, tags: [] });
  });

  it("lit appareil, lieu, étiquettes et période", () => {
    const input = parseRankSettingsInput(new URLSearchParams("appareil=ordinateur&lieu=2250&etiquettes=Marque, blog&periode=3m&comparer=0"));
    expect(input).toEqual({ device: "desktop", locationCode: 2250, period: { key: "3m", compare: false }, tags: ["marque", "blog"] });
  });

  it("accepte un objet de paramètres (Next.js) et ne prend que la première valeur", () => {
    expect(parseRankSettingsInput({ appareil: ["mobile", "ordinateur"], lieu: "0" }).device).toBe("mobile");
    expect(parseRankSettingsInput({ lieu: "0" }).locationCode).toBe(0);
  });

  it("valeurs invalides ignorées", () => {
    const input = parseRankSettingsInput(new URLSearchParams("appareil=tablette&lieu=-5&periode=zz&comparer=peut-etre"));
    expect(input).toEqual({ device: null, locationCode: null, period: { key: "28d", compare: true }, tags: [] });
    expect(parseRankSettingsInput(new URLSearchParams("lieu=12.5")).locationCode).toBeNull();
    expect(parseRankSettingsInput(new URLSearchParams("lieu=abc")).locationCode).toBeNull();
    expect(parseRankSettingsInput(new URLSearchParams("lieu=")).locationCode).toBeNull();
    expect(parseRankSettingsInput(new URLSearchParams("appareil=desktop")).device).toBeNull();
  });

  it("étiquettes : minuscules, sans doublon ni vide, 20 au plus", () => {
    expect(parseRankSettingsInput(new URLSearchParams("etiquettes=A,a,, b ,A")).tags).toEqual(["a", "b"]);
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(",");
    expect(parseRankSettingsInput(new URLSearchParams(`etiquettes=${many}`)).tags).toHaveLength(20);
  });
});

describe("withRankSettings", () => {
  it("écrit sans toucher aux autres paramètres (dont periode et comparer)", () => {
    const out = withRankSettings("onglet=pages&periode=3m&comparer=0", { device: "desktop", locationCode: 2384, tags: ["a", "b"] });
    expect(out.get("onglet")).toBe("pages");
    expect(out.get("periode")).toBe("3m");
    expect(out.get("comparer")).toBe("0");
    expect(out.get("appareil")).toBe("ordinateur");
    expect(out.get("lieu")).toBe("2384");
    expect(out.get("etiquettes")).toBe("a,b");
  });

  it("retire un paramètre quand la valeur est null ou vide, ne touche pas ce qui n'est pas dans le patch", () => {
    const base = new URLSearchParams("appareil=mobile&lieu=2250&etiquettes=a");
    expect(withRankSettings(base, { device: null }).toString()).toBe("lieu=2250&etiquettes=a");
    expect(withRankSettings(base, { locationCode: null, tags: [] }).toString()).toBe("appareil=mobile");
    expect(withRankSettings(base, {}).toString()).toBe(base.toString());
    expect(base.get("appareil")).toBe("mobile"); // la base n'est pas modifiée
  });

  it("le lieu 0 est conservé (historique), un lieu invalide est retiré", () => {
    expect(withRankSettings("", { locationCode: 0 }).get("lieu")).toBe("0");
    expect(withRankSettings("lieu=5", { locationCode: -1 }).has("lieu")).toBe(false);
  });

  it("aller-retour parse puis with puis parse", () => {
    const patch = { device: "desktop" as const, locationCode: 2250, tags: ["x", "y"] };
    const input = parseRankSettingsInput(withRankSettings("periode=12m", patch));
    expect(input).toMatchObject({ ...patch, period: { key: "12m", compare: true } });
  });
});
