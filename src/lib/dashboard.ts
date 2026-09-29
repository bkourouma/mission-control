import { prisma } from "@/lib/db";

/** Sans battement de cœur depuis ce délai, le VPS est considéré « hors ligne ». */
export const HEARTBEAT_TIMEOUT_MS = 5 * 60_000;

export type HealthState = "ONLINE" | "BUSY" | "ERROR" | "OFFLINE" | "UNKNOWN";

export interface HealthView {
  state: HealthState;
  message: string | null;
  cpuPercent: number | null;
  memPercent: number | null;
  diskPercent: number | null;
  receivedAt: Date | null;
}

/** Données de l'écran d'accueil (côté serveur, lues directement en base). */
export async function getDashboardData() {
  const now = Date.now();
  const [heartbeat, tasks, runningCount, errorCount24h, messages, alerts, projects] = await Promise.all([
    prisma.systemHeartbeat.findFirst({ orderBy: { receivedAt: "desc" } }),
    prisma.openClawTask.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
    prisma.openClawTask.count({ where: { status: { in: ["RUNNING", "QUEUED"] } } }),
    prisma.openClawTask.count({ where: { status: "ERROR", createdAt: { gt: new Date(now - 86_400_000) } } }),
    prisma.whatsAppMessage.findMany({ orderBy: { receivedAt: "desc" }, take: 6 }),
    prisma.whatsAppMessage.findMany({ where: { isAlert: true }, orderBy: { receivedAt: "desc" }, take: 2 }),
    prisma.project.findMany({
      where: { status: { not: "DONE" } },
      orderBy: { updatedAt: "desc" },
      take: 4,
      include: { milestones: { orderBy: { position: "asc" } } },
    }),
  ]);

  const health: HealthView = heartbeat
    ? {
        // Le battement de démonstration (npm run db:seed) ne « vieillit » jamais : l'aperçu reste vivant.
        state: heartbeat.source !== "demo" && now - heartbeat.receivedAt.getTime() > HEARTBEAT_TIMEOUT_MS ? "OFFLINE" : heartbeat.status,
        message: heartbeat.message,
        cpuPercent: heartbeat.cpuPercent,
        memPercent: heartbeat.memPercent,
        diskPercent: heartbeat.diskPercent,
        receivedAt: heartbeat.receivedAt,
      }
    : { state: "UNKNOWN", message: null, cpuPercent: null, memPercent: null, diskPercent: null, receivedAt: null };

  return { health, tasks, runningCount, errorCount24h, messages, alerts, projects };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;
