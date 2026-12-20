import type { AppConfig } from "./env.js";
import { connectPrisma, disconnectPrisma, getPrismaClient, isPrismaReady } from "./prisma-client.js";

export class DatabaseConnectionError extends Error {
  constructor() {
    super("Unable to connect to PostgreSQL.");
    this.name = "DatabaseConnectionError";
  }
}

let activeDatabaseUrl: string | undefined;

export async function connectDatabase(config: AppConfig): Promise<void> {
  const client = getPrismaClient(config.databaseUrl);
  try {
    await connectPrisma(client);
    await client.$queryRaw`SELECT 1`;
    activeDatabaseUrl = config.databaseUrl;
  } catch {
    try { await disconnectPrisma(client); } catch { /* keep the sanitized connection error */ }
    throw new DatabaseConnectionError();
  }
}

export async function disconnectDatabase(): Promise<void> {
  const databaseUrl = activeDatabaseUrl;
  activeDatabaseUrl = undefined;
  if (databaseUrl) await disconnectPrisma(getPrismaClient(databaseUrl));
}

export async function isDatabaseReady(): Promise<boolean> {
  if (!activeDatabaseUrl) return false;
  return isPrismaReady(getPrismaClient(activeDatabaseUrl));
}
