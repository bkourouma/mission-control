import { apiHandler, notFound } from "@/lib/http";
import { getBranding } from "@/lib/seo/reports/branding";

export const dynamic = "force-dynamic";

/**
 * Image du logo de la structure. Le paramètre `?v=<updatedAt>` ajouté par l'appelant sert seulement à renouveler le cache
 * du navigateur : la route l'ignore. Les en-têtes interdisent toute exécution de contenu, même pour un SVG ouvert seul.
 */
export const GET = apiHandler(async () => {
  const { logo } = await getBranding();
  if (!logo) throw notFound("Logo");
  return new Response(new Uint8Array(Buffer.from(logo.data, "base64")), {
    headers: {
      "Content-Type": logo.mime,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
});
