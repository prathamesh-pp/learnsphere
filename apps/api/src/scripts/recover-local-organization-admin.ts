import { randomUUID, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import dotenv from "dotenv";
import { loadConfig } from "../config/env.js";
import { disconnectPrisma, getPrismaClient } from "../config/prisma-client.js";
import { PrismaIdentityService } from "../services/prisma-identity.service.js";

const target = Object.freeze({
  userId: "c38e43b4275410c6d7494ab9",
  email: "walkthrough.organization-admin.58d36115c2@example.test",
  organizationId: "c90a5cb4c717e0ceff35bfd1",
  organizationName: "LearnSphere Local Walkthrough 58d36115c2",
});

function checkDatabaseUrl(urlText: string): void {
  const url = new URL(urlText);
  const params = [...url.searchParams];
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "5433" || url.pathname !== "/learnsphere_identity_test" || decodeURIComponent(url.username) !== "learnsphere_test" || params.some(([key, value]) => key !== "schema" || value !== "public") || url.searchParams.getAll("schema").length > 1) {
    throw new Error("Configured database target is not the authorized isolated local database.");
  }
}

async function readHidden(label: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") throw new Error("A TTY is required for hidden password entry.");
  return new Promise((resolveValue, reject) => {
    const decoder = new StringDecoder("utf8");
    let value = "";
    const restore = () => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
    };
    const onData = (chunk: Buffer) => {
      for (const character of decoder.write(chunk)) {
        if (character === "\u0003") {
          restore();
          reject(new Error("Password entry cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          restore();
          resolveValue(value);
          return;
        }
        if (character === "\u007f" || character === "\b") value = Array.from(value).slice(0, -1).join("");
        else if (character >= " " && character !== "\u007f") value += character;
      }
    };
    process.stdout.write(label);
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

function equalSecret(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

async function main(): Promise<void> {
  dotenv.config({ path: resolve(process.cwd(), ".env") });
  const config = loadConfig();
  if (config.nodeEnv !== "development") throw new Error("Recovery is available only when NODE_ENV is development.");
  checkDatabaseUrl(config.databaseUrl);

  const prisma = getPrismaClient(config.databaseUrl);
  try {
    const checks = await prisma.$queryRaw<Array<{
      database: string; role: string; host: string | null; port: number; version: string;
      isSuperuser: boolean; canCreateDb: boolean; canCreateRole: boolean; canReplicate: boolean; canBypassRls: boolean;
      canConnect: boolean; canUsePublic: boolean;
    }>>`SELECT current_database() AS database, current_user AS role, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('server_version') AS version, r.rolsuper AS "isSuperuser", r.rolcreatedb AS "canCreateDb", r.rolcreaterole AS "canCreateRole", r.rolreplication AS "canReplicate", r.rolbypassrls AS "canBypassRls", has_database_privilege(current_user, current_database(), 'CONNECT') AS "canConnect", has_schema_privilege(current_user, 'public', 'USAGE') AS "canUsePublic" FROM pg_roles r WHERE r.rolname = current_user`;
    const identity = checks[0];
    if (!identity || identity.database !== "learnsphere_identity_test" || identity.role !== "learnsphere_test" || identity.host !== "127.0.0.1" || String(identity.port) !== "5433" || !/^18\.6(?:\s|$)/.test(identity.version) || identity.isSuperuser || identity.canCreateDb || identity.canCreateRole || identity.canReplicate || identity.canBypassRls || !identity.canConnect || !identity.canUsePublic) {
      throw new Error("Live PostgreSQL identity, version, or restricted-role checks did not match the authorized local target.");
    }
    const [organization, user] = await Promise.all([
      prisma.organization.findFirst({ where: { id: target.organizationId, name: target.organizationName, status: "active" }, select: { id: true, name: true, kind: true } }),
      prisma.user.findFirst({ where: { id: target.userId, emailNormalized: target.email }, include: { credential: true, memberships: { where: { status: "active", tenantId: target.organizationId }, include: { roleBindings: { select: { role: true } } } } } }),
    ]);
    const membership = user?.memberships[0];
    const roles = membership?.roleBindings.map(({ role }) => role) ?? [];
    if (!organization || organization.kind === "company" || !user || user.status !== "active" || !user.credential || user.memberships.length !== 1 || !roles.includes("ORGANIZATION_ADMIN")) {
      throw new Error("The exact active walkthrough Organization Admin account and membership were not found; recovery was not attempted.");
    }

    process.stdout.write(`Verified database: ${identity.database} at ${identity.host}:${identity.port} as ${identity.role} (PostgreSQL ${identity.version}).\n`);
    process.stdout.write(`Target account: ${user.emailNormalized} (${user.id}), active ${roles.join(", ")} member of ${organization.name} (${organization.id}).\n`);
    process.stdout.write(`Current MFA state: ${user.credential.mfaEnabled ? "enabled" : "disabled"}.\n`);
    process.stdout.write("This recovery will set a new password, clear this account's existing MFA setup and recovery codes, revoke its active sessions, and write an organization audit event. It does not change roles, memberships, or other accounts. You will need to enable MFA again in Security Settings before organization member-management requests will be allowed.\n");
    const confirmation = await promptLine(`Type RECOVER ${target.userId} to continue: `);
    if (confirmation !== `RECOVER ${target.userId}`) throw new Error("Confirmation did not match; no account change was requested.");
    const password = await readHidden("New password (hidden): ");
    const repeated = await readHidden("Repeat new password (hidden): ");
    if (password.length < 12 || password.length > 128 || !equalSecret(password, repeated)) throw new Error("Password entry did not meet the length or confirmation requirement.");

    const identityService = new PrismaIdentityService(prisma, config);
    const result = await identityService.recoverLocalOrganizationAdminAccess({ newPassword: password, requestId: `local-admin-recovery-${randomUUID()}` });
    const login = await identityService.login({ email: target.email, password });
    const authenticated = await identityService.authenticate(login.session.token);
    if (!authenticated || authenticated.userId !== result.userId) throw new Error("Password authentication verification failed after recovery; review the account state before retrying.");
    await identityService.revoke(login.session.token);
    process.stdout.write(`Recovery completed for ${target.email}. Organization roles remain ${result.roles.join(", ")}; ${result.sessionsRevoked} prior sessions were revoked; MFA was reset. Password authentication succeeded and the verification session was closed.\n`);
    process.stdout.write("Next: sign in at the local LearnSphere site, open Security Settings, enroll an authenticator, and complete MFA verification. Then use Organization > Members to invite the Instructor.\n");
  } finally {
    await disconnectPrisma(prisma);
  }
}

async function promptLine(label: string): Promise<string> {
  const readline = await import("node:readline/promises");
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return await terminal.question(label); } finally { terminal.close(); }
}

main().catch(() => {
  process.stderr.write("Local Organization Admin recovery stopped. No credential values or connection details were printed; inspect the local terminal and database state before retrying.\n");
  process.exitCode = 1;
});
