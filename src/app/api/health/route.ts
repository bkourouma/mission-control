import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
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
