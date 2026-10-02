import type { MetadataRoute } from "next";

/** Installation sur l'écran d'accueil (Android / iPhone / ordinateur). Public : le navigateur le lit sans cookie de session. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Mission Control",
    short_name: "Mission",
    description: "Emails, projets, sites et alertes : ton centre de pilotage.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#14161f",
    theme_color: "#14161f",
    lang: "fr",
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512?maskable=1", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
