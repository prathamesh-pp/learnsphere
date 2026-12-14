import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

type PrismaGlobal = typeof globalThis & { learnspherePrismaClients?: Map<string, PrismaClient> };

/** One PostgreSQL client per API process, shared across hot reload imports. */
export function getPrismaClient(databaseUrl: string): PrismaClient {
  if (!databaseUrl.trim()) throw new Error("DATABASE_URL is required.");
  const processGlobal = globalThis as PrismaGlobal;
  processGlobal.learnspherePrismaClients ??= new Map();
  const existing = processGlobal.learnspherePrismaClients.get(databaseUrl);
  if (existing) return existing;
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  processGlobal.learnspherePrismaClients.set(databaseUrl, client);
  return client;
}

export async function connectPrisma(client: PrismaClient): Promise<void> {
  await client.$connect();
}

export async function disconnectPrisma(client: PrismaClient): Promise<void> {
  await client.$disconnect();
  const processGlobal = globalThis as PrismaGlobal;
  for (const [url, cached] of processGlobal.learnspherePrismaClients?.entries() ?? []) {
    if (cached === client) {
      processGlobal.learnspherePrismaClients?.delete(url);
      break;
    }
  }
}

export async function isPrismaReady(client: PrismaClient): Promise<boolean> {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
