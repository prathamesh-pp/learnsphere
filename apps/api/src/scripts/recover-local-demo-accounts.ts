import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { loadConfig } from "../config/env.js";
import { disconnectPrisma, getPrismaClient } from "../config/prisma-client.js";
import { assertLocalDemoRecoveryTarget, LOCAL_DEMO_ACCOUNT_TARGETS, PrismaIdentityService } from "../services/prisma-identity.service.js";

function createTemporaryPasswords(): Map<string, string> {
  const passwords = new Map<string, string>();
  const used = new Set<string>();
  for (const { email } of LOCAL_DEMO_ACCOUNT_TARGETS) {
    let password = "";
    do { password = randomBytes(32).toString("base64url"); } while (used.has(password));
    used.add(password);
    passwords.set(email, password);
  }
  return passwords;
}

async function confirmRecovery(): Promise<boolean> {
  const readline = await import("node:readline/promises");
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question("Type RESET THESE FOUR LOCAL DEMO PASSWORDS to continue: ");
    return answer === "RESET THESE FOUR LOCAL DEMO PASSWORDS";
  } finally {
    terminal.close();
  }
}

async function main(): Promise<void> {
  dotenv.config({ path: resolve(process.cwd(), ".env") });
  const config = loadConfig();
  assertLocalDemoRecoveryTarget(config.nodeEnv, config.databaseUrl);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("An interactive local terminal is required.");

  process.stdout.write("This will replace only the password credentials for these four existing local demo accounts. Their account records, roles, memberships, MFA settings, and sessions will remain unchanged. Generated passwords will be printed once below and cannot be retrieved later.\n");
  process.stdout.write(`${LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email, role }) => `  ${email} (${role})`).join("\n")}\n`);
  if (!(await confirmRecovery())) throw new Error("Confirmation did not match; no account changes were made.");

  const passwords = createTemporaryPasswords();
  const prisma = getPrismaClient(config.databaseUrl);
  try {
    const identity = new PrismaIdentityService(prisma, config);
    const recovered = await identity.recoverLocalDemoAccountPasswords([...passwords].map(([email, password]) => ({ email, password })));
    process.stdout.write("Recovery completed. Store these temporary passwords securely; they are shown only once.\n");
    for (const email of recovered) process.stdout.write(`${email}: ${passwords.get(email)}\n`);
  } finally {
    await disconnectPrisma(prisma);
  }
}

main().catch(() => {
  process.stderr.write("Local demo account recovery stopped. No passwords, hashes, or connection details were printed by the error handler.\n");
  process.exitCode = 1;
});
