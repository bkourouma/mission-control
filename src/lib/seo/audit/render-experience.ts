import { z } from "zod";

const boundedCount = z.number().int().min(0).max(1_000_000);
export const pageExperienceSchema = z.object({
  viewportWidth: boundedCount, documentWidth: boundedCount, overflowPx: boundedCount,
  visibleForms: boundedCount, submitControls: boundedCount, invalidFormActions: boundedCount,
  actionableLinks: boundedCount, expectedTargets: boundedCount, missingTargets: boundedCount,
});
export type PageExperience = z.infer<typeof pageExperienceSchema>;

/** Expression Chromium fixe. Elle ne clique, ne remplit et n'envoie aucun formulaire. */
export function pageExperienceScript(selectors: readonly string[] = []): string {
  const wanted = selectors.filter(selector => selector.length <= 200).slice(0, 10);
  return `(() => {
    const visible = element => element.getClientRects().length > 0;
    const forms = Array.from(document.querySelectorAll('form')).filter(visible);
    const links = Array.from(document.querySelectorAll('a[href]')).filter(visible);
    const viewportWidth = document.documentElement.clientWidth;
    const documentWidth = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0);
    const wanted = ${JSON.stringify(wanted)};
    const result = {
      viewportWidth, documentWidth, overflowPx: Math.max(0, documentWidth - viewportWidth),
      visibleForms: forms.length,
      submitControls: forms.filter(form => Array.from(form.querySelectorAll('button:not([type]),button[type=submit],input[type=submit]')).some(control => !control.disabled && visible(control))).length,
      invalidFormActions: forms.filter(form => { try { const url = new URL(form.getAttribute('action') || location.href, location.href); return url.protocol !== 'https:' || Boolean(url.username || url.password); } catch { return true; } }).length,
      actionableLinks: links.filter(link => { const href = link.getAttribute('href') || ''; return (/^(https?:|mailto:|tel:)/i.test(href) || href.startsWith('/')) && href !== '/#'; }).length,
      expectedTargets: wanted.length,
      missingTargets: wanted.filter(selector => { try { const target = document.querySelector(selector); return !target || !visible(target); } catch { return true; } }).length
    };
    for (const key of Object.keys(result)) result[key] = Math.min(1000000, Math.max(0, Math.trunc(result[key])));
    return result;
  })()`;
}

export function parsePageExperience(value: unknown): PageExperience | null {
  const parsed = pageExperienceSchema.safeParse(value);
  return parsed.success && parsed.data.viewportWidth > 0 ? parsed.data : null;
}
