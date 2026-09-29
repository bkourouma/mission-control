import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Librairies serveur à charger telles quelles (natives ou à sockets longs) plutôt que bundlées.
  serverExternalPackages: ["better-sqlite3", "imapflow", "mailparser", "nodemailer"],
};

export default nextConfig;
