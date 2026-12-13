import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

type PrismaGlobal = typeof globalThis & { learnspherePrisma?: PrismaClient };

/** One PostgreSQL client per API process, shared across hot reload imports. */
export function getPrismaClient(databaseUrl: string): PrismaClient {
  if (!databaseUrl.trim()) throw new Error("DATABASE_URL is required.");
  const processGlobal = globalThis as PrismaGlobal;
  processGlobal.learnspherePrisma ??= new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  return processGlobal.learnspherePrisma;
}

export async function connectPrisma(client: PrismaClient): Promise<void> {
  await client.$connect();
}

export async function disconnectPrisma(client: PrismaClient): Promise<void> {
  await client.$disconnect();
}

export async function isPrismaReady(client: PrismaClient): Promise<boolean> {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
