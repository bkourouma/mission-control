import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProjectsMenu } from "./projects-menu";

// Le menu réel ne rend ses entrées qu'une fois ouvert (portail) : remplacé par un rendu à plat.
vi.mock("@/components/ui/dropdown-menu", () => {
  const slot = ({ render, children }: { render?: ReactElement; children?: ReactNode }) =>
    render ? cloneElement(render, undefined, children) : children;
  return { DropdownMenu: slot, DropdownMenuTrigger: slot, DropdownMenuContent: slot, DropdownMenuItem: slot };
});

describe("ProjectsMenu", () => {
  it("garde les écrans voisins accessibles derrière un bouton secondaire « Plus »", () => {
    const html = renderToStaticMarkup(createElement(ProjectsMenu));
    expect(html).toMatch(/<button[^>]*>.*Plus<\/button>/);
    expect(html).toMatch(/href="\/seo\/operations"[^>]*>.*?Opérations SEO/);
    expect(html).toMatch(/href="\/seo\/dossiers"[^>]*>.*?Gérer les dossiers/);
  });
});
