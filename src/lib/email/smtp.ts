import nodemailer from "nodemailer";
import type { ServerSettings } from "@/lib/email/types";

/**
 * Vérifie qu'on peut se connecter au serveur d'envoi (SMTP) avec ces identifiants — sans envoyer de mail.
 * L'envoi de réponses (nodemailer.sendMail) s'appuiera sur ce même transport : voir docs/ROADMAP.md.
 */
export async function verifySmtp(server: ServerSettings, username: string, password: string): Promise<void> {
  const transport = nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.secure,
    auth: { user: username, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}
