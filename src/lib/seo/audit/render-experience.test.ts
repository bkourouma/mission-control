import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { pageExperienceScript, parsePageExperience } from "./render-experience";

describe("lecture mobile et conversion sans interaction", () => {
  function observe(options: { width: number; scroll: number; formAction?: string; disabled?: boolean; expected?: boolean }) {
    const visible = () => [{ width: 100, height: 20 }];
    const button = { disabled: options.disabled ?? false, getClientRects: visible };
    const form = { getClientRects: visible, querySelectorAll: () => [button], getAttribute: () => options.formAction ?? "/contact" };
    const link = { getClientRects: visible, getAttribute: () => "/tarifs" };
    const document = {
      documentElement: { clientWidth: options.width, scrollWidth: options.scroll }, body: { scrollWidth: options.scroll },
      querySelectorAll: (selector: string) => selector === "form" ? [form] : [link],
      querySelector: () => options.expected ? link : null,
    };
    const result = runInNewContext(pageExperienceScript(["[data-conversion=contact]"]), { document, location: { href: "https://site.test/contact" }, URL });
    return parsePageExperience(JSON.parse(JSON.stringify(result)));
  }
  it("relève le débordement et une cible de conversion manquante", () => {
    expect(observe({ width: 390, scroll: 450 })).toMatchObject({ viewportWidth: 390, overflowPx: 60, visibleForms: 1, submitControls: 1, missingTargets: 1, invalidFormActions: 0 });
  });
  it("détecte une action de formulaire non HTTPS et un bouton désactivé", () => {
    expect(observe({ width: 390, scroll: 390, formAction: "javascript:alert(1)", disabled: true, expected: true })).toMatchObject({ overflowPx: 0, missingTargets: 0, invalidFormActions: 1, submitControls: 0 });
  });
  it("refuse des dimensions illisibles ou une fenêtre vide", () => {
    expect(parsePageExperience({ viewportWidth: 390 })).toBeNull();
    expect(observe({ width: 0, scroll: 0 })).toBeNull();
  });
});
