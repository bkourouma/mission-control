import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = sessionSecret();

  // 1. Contrôle par jeton Bearer (interne agent / script de santé)
  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : null;
  const customHeaderToken = req.headers.get("x-health-token")?.trim();
  const token = bearerToken || customHeaderToken;

  const agentToken = process.env.AGENT_TOKEN?.trim();
  const healthToken = process.env.HEALTH_TOKEN?.trim();
  const isTokenValid = Boolean(
    token && (
      (agentToken && token === agentToken) ||
      (healthToken && token === healthToken)
    )
  );

  // 2. Contrôle de session : exige impérativement que la double authentification soit complétée (mfa: true)
  const sessionValue = req.cookies.get(SESSION_COOKIE)?.value;
  const session = sessionValue && secret ? verifySession(sessionValue, secret) : null;
  const isSessionValid = Boolean(session && session.mfa === true);

  if (!isTokenValid && !isSessionValid) {
    // En production sans mot de passe configuré : refus absolu (503) pour ne jamais exposer la sonde
    if (process.env.NODE_ENV === "production" && !secret) {
      return NextResponse.json({ error: "DASHBOARD_PASSWORD n'est pas configuré : accès refusé." }, { status: 503 });
    }
    // En production ou dès qu'un secret existe : 401 Non authentifié
    if (secret || process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Non authentifié ou double authentification (MFA) requise." }, { status: 401 });
    }
  }

  const now = new Date();
  let dbOk = false;
  let workerStatus: "ONLINE" | "STALE" | "ABSENT" = "ABSENT";
  let lastHeartbeatAt: string | null = null;

  try {
    // 1. Test base de données
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;

    // 2. Vérification du dernier signe de vie du worker
    const latestHeartbeat = await prisma.systemHeartbeat.findFirst({
      where: { source: "worker" },
      orderBy: { receivedAt: "desc" },
      select: { receivedAt: true, status: true },
    });

    if (latestHeartbeat) {
      lastHeartbeatAt = latestHeartbeat.receivedAt.toISOString();
      const ageMs = now.getTime() - latestHeartbeat.receivedAt.getTime();
      // En ligne si battement reçu il y a moins de 5 minutes
      if (ageMs < 5 * 60 * 1000) {
        workerStatus = "ONLINE";
      } else {
        workerStatus = "STALE";
      }
    }
  } catch {
    dbOk = false;
  }

  const isHealthy = dbOk && workerStatus === "ONLINE";
  const status = isHealthy ? "OK" : dbOk ? "DEGRADED" : "UNHEALTHY";

  return NextResponse.json(
    {
      status,
      timestamp: now.toISOString(),
      version: process.env.npm_package_version ?? "0.1.0",
      commitSha: process.env.GIT_COMMIT_SHA ?? process.env.MC_BUILD_SHA ?? null,
      database: dbOk ? "CONNECTED" : "DISCONNECTED",
      worker: {
        status: workerStatus,
        lastHeartbeatAt,
      },
    },
    { status: dbOk ? 200 : 503 }
  );
}
