import { describe, it, expect } from "vitest";
import {
  hasReturnedPageLink,
  hasLiteralMdxLink,
  hasPinnedImmoBlogLink,
  isDedicatedPermanentRedirect,
  postContentIsLocaleAccessor,
  IMMO_LINK_RENDERERS,
} from "./editorial-links";
import { createHash } from "node:crypto";
import renderers from "./fixtures/immotopia-link-renderers.json";
const target = "https://site.test/target",
  domain = "site.test";
describe("editorial links are rendered evidence, not a string match", () => {
  it("accepts only literal contextual anchors in returned JSX or an imported Next Link", () => {
    expect(
      hasReturnedPageLink(
        'export default function Page(){return <main><a href="/target">Target</a></main>}',
        target,
        domain,
      ),
    ).toBe(true);
    expect(
      hasReturnedPageLink(
        'import NextLink from "next/link";export default function Page(){return <main><NextLink href="/target">Target</NextLink></main>}',
        target,
        domain,
      ),
    ).toBe(true);
  });
  it.each([
    'export default function Page(){return <head><link rel="canonical" href="/target"/></head>}',
    'export default function Page(){return <Widget href="/target">Target</Widget>}',
    'export default function Page(){return <Widget><a href="/target">Target</a></Widget>}',
    'export default function Page(){const unused="<a href=\"/target\">Target</a>";return <main>Text</main>}',
    'export default function Page(){/* <a href="/target">Target</a> */return <main>Text</main>}',
    'export default function Page(){return <main>{false && <a href="/target">Target</a>}</main>}',
    'export default function Page(){return <a {...props} href="/target">Target</a>}',
    'import Link from "next/link";export default function Page({Link}){return <Link href="/target">Target</Link>}',
  ])("rejects non-rendered, canonical, ambiguous or masked links", (text) =>
    expect(hasReturnedPageLink(text, target, domain)).toBe(false),
  );
  it("requires a plain MDX anchor outside code, comments and expressions", () => {
    expect(
      hasLiteralMdxLink('Texte <a href="/target">Target</a>', target, domain),
    ).toBe(true);
    for (const text of [
      '```html\n<a href="/target">Target</a>\n```',
      '`<a href="/target">Target</a>`',
      '<!-- <a href="/target">Target</a> -->',
      '{false && <a href="/target">Target</a>}',
    ])
      expect(hasLiteralMdxLink(text, target, domain)).toBe(false);
  });
  it("uses the real pinned Immo renderer and only its rendered intro/productLinks fields", () => {
    for (const [path, hash] of Object.entries(IMMO_LINK_RENDERERS))
      expect(
        createHash("sha256")
          .update(renderers[path as keyof typeof renderers])
          .digest("hex"),
      ).toBe(hash);
    expect(
      hasPinnedImmoBlogLink(
        '{slug:"old",fr:{intro:"Voir [Target](/target)",productLinks:[]}}',
        target,
        domain,
      ),
    ).toBe(true);
    expect(
      hasPinnedImmoBlogLink(
        '{slug:"old",fr:{intro:"Text",productLinks:[{href:"/target",label:"Target"}]}}',
        target,
        domain,
      ),
    ).toBe(true);
    expect(
      hasPinnedImmoBlogLink(
        '{slug:"old",fr:{intro:"Text",unused:"[Target](/target)",productLinks:[]}}',
        target,
        domain,
      ),
    ).toBe(false);
    expect(
      hasPinnedImmoBlogLink(
        '{slug:"old",fr:{intro:"<a href=\"/target\">Target</a>",productLinks:[]}}',
        target,
        domain,
      ),
    ).toBe(false);
    expect(
      postContentIsLocaleAccessor(
        "export const postContent=(p,locale)=>p[locale]",
      ),
    ).toBe(true);
    expect(
      postContentIsLocaleAccessor(
        'export const postContent=(p,locale)=>({intro:"Hidden"})',
      ),
    ).toBe(false);
  });
});
describe("permanent redirect bindings", () => {
  const start = 'import {permanentRedirect} from "next/navigation";';
  it("accepts the dedicated server route redirect", () =>
    expect(
      isDedicatedPermanentRedirect(
        start + 'export default function Page(){permanentRedirect("/target");}',
        "/target",
      ),
    ).toBe(true));
  it.each([
    start +
      'export default function Page(permanentRedirect){permanentRedirect("/target");}',
    '"use client";' +
      start +
      'export default function Page(){permanentRedirect("/target");}',
    start +
      'const permanentRedirect=()=>{};export default function Page(){permanentRedirect("/target");}',
    start +
      'export {default} from "./other";export default function Page(){permanentRedirect("/target");}',
    start + 'export default function Page(){permanentRedirect("/target");',
  ])(
    "rejects masked imports, client code, reexports and parse errors",
    (text) => expect(isDedicatedPermanentRedirect(text, "/target")).toBe(false),
  );
});
