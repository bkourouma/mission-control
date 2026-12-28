import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Alert, Callout } from "./alert";
import { Avatar } from "./avatar";
import { Breadcrumb } from "./breadcrumb";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Kbd } from "./kbd";
import { PageHeader } from "./page-header";
import { PageShell } from "./page-shell";
import { Progress } from "./progress";
import { StatCard } from "./stat-card";
import { FilterBar, Toolbar } from "./toolbar";

const html = (node: ReactElement) => renderToStaticMarkup(node);

describe("PageHeader", () => {
  it("titre h1, description, actions qui passent à la ligne sans shrink-0", () => {
    const out = html(h(PageHeader, { title: "Contacts", description: "Vos prospects.", actions: h("button", null, "Ajouter") }));
    expect(out).toContain("<h1");
    expect(out).toContain("Vos prospects.");
    expect(out).toContain("basis-[min(100%,26rem)]");
    expect(out).not.toMatch(/flex max-w-full[^"]*\sshrink-0/);
  });
  it("h2, subtitle, icône masquée et fil d'Ariane", () => {
    const out = html(h(PageHeader, { title: "Fiche", as: "h2", subtitle: "Détail", icon: h("svg"), breadcrumbs: [{ label: "CRM", href: "/crm" }, { label: "Fiche" }] }));
    expect(out).toContain("<h2");
    expect(out).toContain("Détail");
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain('href="/crm"');
  });
});

describe("Breadcrumb et PageShell", () => {
  it("dernière étape courante et non cliquable", () => {
    const out = html(h(Breadcrumb, { items: [{ label: "A", href: "/a" }, { label: "B", href: "/b" }] }));
    expect(out).toContain('aria-current="page"');
    expect(out).not.toContain('href="/b"');
    expect(html(h(Breadcrumb, { items: [] }))).toBe("");
  });
  it("largeur selon la taille", () => {
    expect(html(h(PageShell, null, "x"))).toContain("max-w-6xl");
    expect(html(h(PageShell, { size: "narrow" }, "x"))).toContain("max-w-3xl");
  });
});

describe("Toolbar et FilterBar", () => {
  it("groupes nommés et zone de recherche", () => {
    expect(html(h(Toolbar, { label: "Actions", children: "x" }))).toContain('role="group" aria-label="Actions"');
    const out = html(h(FilterBar, { search: h("input"), filters: h("button", null, "Tous") }));
    expect(out).toContain('role="search"');
    expect(out).toContain("no-scrollbar");
  });
});

describe("Alert, ErrorState, EmptyState", () => {
  it("rôle selon la variante, sans bordure latérale épaisse", () => {
    for (const variant of ["error", "warning"] as const) expect(html(h(Alert, { variant, title: "T" }))).toContain('role="alert"');
    for (const variant of ["info", "success"] as const) {
      const out = html(h(Callout, { variant, title: "T" }));
      expect(out).toContain('role="status"');
      expect(out).not.toMatch(/border-l-/);
    }
    expect(html(h(Alert, { role: "none", title: "T" }))).not.toContain("role=");
  });
  it("erreur : « Réessayer » seulement si onRetry, action libre acceptée", () => {
    const out = html(h(ErrorState, { onRetry: () => {} }));
    expect(out).toContain('role="alert"');
    expect(out).toContain("Réessayer");
    const free = html(h(ErrorState, { action: h("a", { href: "/" }, "Accueil") }));
    expect(free).toContain("Accueil");
    expect(free).not.toContain("Réessayer");
  });
  it("état vide : compatible, avec titre réel en option", () => {
    const out = html(h(EmptyState, { title: "Rien", description: "Ajoutez un contact.", action: h("button", null, "Ajouter") }));
    expect(out).toContain('role="status"');
    expect(out).toContain(">Ajouter<");
    expect(html(h(EmptyState, { title: "Rien", headingLevel: 2 }))).toContain("<h2");
  });
});

describe("StatCard", () => {
  const base = { label: "Position", value: "7" };
  it("tendance en texte et icône, baisse favorable en option", () => {
    const bad = html(h(StatCard, { ...base, trend: { direction: "down", label: "2 places" } }));
    expect(bad).toContain("Baisse : 2 places");
    expect(bad).toContain('data-tone="bad"');
    expect(bad).toContain("<svg");
    expect(html(h(StatCard, { ...base, lowerIsBetter: true, trend: { direction: "down" } }))).toContain('data-tone="good"');
    expect(html(h(StatCard, { ...base, trend: { direction: "flat" } }))).toContain("Stable");
  });
  it("aide, lien et chargement", () => {
    const out = html(h(StatCard, { ...base, help: "Rang moyen.", href: "/seo" }));
    expect(out).toContain('aria-label="Aide : Position"');
    expect(out).toContain("Rang moyen.");
    expect(out).toContain('href="/seo"');
    expect(html(h(StatCard, { ...base, loading: true }))).toContain('aria-busy="true"');
  });
});

describe("Progress, Avatar, Kbd", () => {
  it("progression nommée et chiffrée, y compris avec un maximum différent de 100", () => {
    const out = html(h(Progress, { label: "Envoi", value: 3, max: 10 }));
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-label="Envoi"');
    expect(out).toContain('aria-valuetext="30 %"');
    expect(html(h(Progress, { label: "Envoi", value: null }))).toContain('aria-valuetext="En cours"');
  });
  it("initiales de repli", () => {
    const out = html(h(Avatar, { name: "Awa Traoré" }));
    expect(out).toContain(">AT<");
    expect(out).toContain('aria-label="Awa Traoré"');
    expect(html(h(Avatar, { name: "", decorative: true }))).toContain(">?<");
  });
  it("touche", () => {
    expect(html(h(Kbd, null, "K"))).toMatch(/<kbd[^>]*>K<\/kbd>/);
  });
});

describe("options de FilterBar et troncature du fil d'Ariane", () => {
  it("wrap remplace le défilement ; searchFullWidth élargit la recherche sur téléphone ; rien par défaut", () => {
    const props = { search: h("input"), filters: h("button", null, "Tous") };
    const plain = html(h(FilterBar, props));
    expect(plain).not.toContain("max-sm:basis-full");
    const out = html(h(FilterBar, { ...props, wrap: true, searchFullWidth: true }));
    expect(out).toContain("flex-wrap items-center gap-2 *:max-w-full");
    expect(out).not.toContain("no-scrollbar");
    expect(out).toContain("max-sm:basis-full");
  });
  it("texte complet en title, étape intermédiaire tronquée, page courante entière", () => {
    const out = html(h(Breadcrumb, { items: [{ label: "Un site au nom très long", href: "/a" }, { label: "Page courante" }] }));
    expect(out).toContain('title="Un site au nom très long"');
    expect(out).toContain('<span class="truncate">Un site au nom très long</span>');
    expect(out).toContain('title="Page courante"');
  });
});
