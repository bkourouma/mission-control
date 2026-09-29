import nodemailer from "nodemailer";
import type { ServerSettings } from "@/lib/email/types";

function transportFor(server: ServerSettings, username: string, password: string) {
  return nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.secure,
    auth: { user: username, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** Vérifie qu'on peut se connecter au serveur d'envoi (SMTP) avec ces identifiants — sans envoyer de mail. */
export async function verifySmtp(server: ServerSettings, username: string, password: string): Promise<void> {
  const transport = transportFor(server, username, password);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

/** Envoie un message MIME déjà construit (`raw`) via SMTP. L'enveloppe fixe l'expéditeur et TOUS les destinataires (à + cc). */
export async function sendViaSmtp(
  server: ServerSettings,
  username: string,
  password: string,
  raw: Buffer,
  envelope: { from: string; to: string[] },
): Promise<void> {
  const transport = transportFor(server, username, password);
  try {
    await transport.sendMail({ envelope, raw });
  } finally {
    transport.close();
  }
}
