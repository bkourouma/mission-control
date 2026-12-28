import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";

const captured = vi.hoisted(() => ({ props: undefined as Record<string, unknown> | undefined }));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children, ...props }: { children: ReactNode }) => {
    captured.props = props;
    return h(Fragment, null, children);
  },
  useTheme: () => ({ theme: "dark", setTheme: () => {} }),
}));

describe("ThemeProvider (providers.tsx)", () => {
  it("sombre par défaut, classe sur <html>, option Système ; les enfants sont rendus", () => {
    const html = renderToStaticMarkup(h(Providers, null, h("p", null, "contenu")));
    expect(html).toContain("<p>contenu</p>");
    expect(captured.props).toMatchObject({ attribute: "class", defaultTheme: "dark", enableSystem: true, disableTransitionOnChange: true });
  });
});
