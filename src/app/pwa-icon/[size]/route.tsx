import { ImageResponse } from "next/og";

/** Icône de l'appli (PNG généré à la volée : aucun fichier binaire à versionner). `?maskable=1` : marge de sécurité pour les icônes rondes d'Android. */
const SIZES = new Set([180, 192, 512]);

export async function GET(req: Request, ctx: RouteContext<"/pwa-icon/[size]">) {
  const { size: raw } = await ctx.params;
  const size = Number(raw);
  if (!SIZES.has(size)) return new Response("Taille inconnue", { status: 404 });
  const maskable = new URL(req.url).searchParams.get("maskable") === "1";
  const glyph = Math.round(size * (maskable ? 0.46 : 0.62));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#14161f" }}>
        <svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="none" stroke="#7c8cff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" />
          <path d="M4 6h.01" />
          <path d="M2.29 9.62A10 10 0 1 0 21.31 8.35" />
          <path d="M16.24 7.76A6 6 0 1 0 8.23 16.67" />
          <path d="M12 18h.01" />
          <path d="M17.99 11.66A6 6 0 0 1 15.77 16.67" />
          <circle cx="12" cy="12" r="2" />
          <path d="m13.41 10.59 5.66-5.66" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
