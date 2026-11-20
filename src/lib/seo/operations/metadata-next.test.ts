import { describe, expect, it } from "vitest";
import { correctNextPage, nextPageSources } from "./metadata-next";

describe("correcteurs Next.js à préconditions explicites", () => {
  it("réutilise le H1 littéral exact sans réécrire le composant et reste idempotent", () => {
    const source = 'import type { Metadata } from "next";\nexport const metadata: Metadata = { openGraph: { title: "École" } };\nexport default function Page(){ return <h1>Gestion scolaire en Côte d’Ivoire</h1>; }';
    const intent = { kind: "TITLE_FROM_H1", h1: "Gestion scolaire en Côte d’Ivoire" } as const;
    const out = correctNextPage(source, "src/app/page.tsx", intent)!;
    expect(out).toContain('title: "Gestion scolaire en Côte d’Ivoire"');
    expect(out.slice(out.indexOf("export default"))).toBe(source.slice(source.indexOf("export default")));
    expect(correctNextPage(out, "src/app/page.tsx", intent)).toBeNull();
    expect(correctNextPage(source, "src/app/page.tsx", { ...intent, h1: "Promesse commerciale inventée" })).toBeNull();
  });
  it("refuse métadonnées dynamiques, spreads, doublons, client et H1 calculés", () => {
    const base = 'export default function Page(){return <h1>Gestion scolaire professionnelle</h1>}';
    for (const prefix of [
      'export async function generateMetadata(){return {title:"invisible"}};',
      'export const metadata = {...other};',
      'export const metadata = {openGraph:{},openGraph:{}};',
      '"use client";',
      'export const metadata = makeMetadata();',
      'export { metadata } from "./shared";',
      'export { build as generateMetadata } from "./shared";',
      'export * from "./shared";',
      'import { metadata } from "./shared";',
    ]) expect(correctNextPage(prefix + base, "app/page.tsx", { kind: "TITLE_FROM_H1", h1: "Gestion scolaire professionnelle" })).toBeNull();
    expect(correctNextPage('export default function Page(){return <h1>{title}</h1>}', "app/page.tsx", { kind: "TITLE_FROM_H1", h1: "Gestion scolaire professionnelle" })).toBeNull();
  });
  it("réutilise uniquement une description OpenGraph littérale existante", () => {
    const description = "Gestion des inscriptions et des emplois du temps pour les établissements scolaires.";
    const source = `export const metadata = {openGraph:{description:${JSON.stringify(description)}}}; export default function Page(){return <p>Texte inchangé</p>}`;
    const out = correctNextPage(source, "app/page.tsx", { kind: "DESCRIPTION_FROM_OPENGRAPH" });
    expect(out).toContain(`description: ${JSON.stringify(description)}`);
    expect(correctNextPage(source.replace(JSON.stringify(description), "descriptionVariable"), "app/page.tsx", { kind: "DESCRIPTION_FROM_OPENGRAPH" })).toBeNull();
  });
  it("corrige seulement les href littéraux de a et du Link réellement importé", () => {
    const source = 'import NextLink from "next/link"; export default function Page(){return <><a href="/ancien">Un</a><NextLink href="/ancien">Deux</NextLink><Widget href="/ancien"/><a {...props} href="/ancien"/><a href={computed}/></>}';
    const intent = { kind: "FOLLOW_INTERNAL_REDIRECT", from: "/ancien", to: "/cible", origin: "https://site.example" } as const;
    const out = correctNextPage(source, "app/page.tsx", intent)!;
    expect(out).toContain('<a href="/cible">');
    expect(out).toContain('<NextLink href="/cible">');
    expect(out).toContain('<Widget href="/ancien"/>');
    expect(out).toContain('<a {...props} href="/ancien"/>');
    expect(correctNextPage(out, "app/page.tsx", intent)).toBeNull();
    expect(correctNextPage(source, "app/page.tsx", { ...intent, to: "https://evil.example/path" })).toBeNull();
    const shadow = 'import Link from "next/link"; export default function Page({Link}:Props){ return <Link href="/ancien"/>; }';
    expect(correctNextPage(shadow, "app/page.tsx", intent)).toBeNull();
  });
  it("résout une route groupée unique et refuse paramètres, interceptions ou doublons", () => {
    expect(nextPageSources(["src/app/(site)/offres/page.tsx", "src/app/[slug]/page.tsx"], "/offres")).toEqual(["src/app/(site)/offres/page.tsx"]);
    expect(nextPageSources(["app/(a)/page.tsx", "app/(b)/page.tsx"], "/")).toEqual([]);
    expect(nextPageSources(["app/(.)offres/page.tsx", "app/@modal/offres/page.tsx"], "/offres")).toEqual([]);
  });
});
