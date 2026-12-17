import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Librairies serveur à charger telles quelles (natives ou à sockets longs) plutôt que bundlées.
  serverExternalPackages: ["better-sqlite3", "imapflow", "mailparser", "nodemailer", "pdf-parse", "pdfjs-dist", "mammoth", "exceljs"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" }, // le dashboard ne s'affiche jamais dans le cadre d'un autre site
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
