import { spawnSync } from "node:child_process";

const npmCli = process.env.npm_execpath;
const npm = "npm";
if (!npmCli) {
  console.error("Run this script through `npm run verify` so the active npm executable can be located.");
  process.exit(1);
}
const checks = [
  ["TypeScript checks", npm, ["run", "typecheck"]],
  ["API unit and HTTP tests", npm, ["test"]],
  ["Frontend tests", npm, ["run", "test", "--workspace", "@lms/web"]],
  ["OpenAPI contract and generated artifact", npm, ["run", "openapi:check"]],
  ["Production builds", npm, ["run", "build"]],
  ["Git whitespace check", "git", ["diff", "--check"]],
];

for (const [label, executable, args] of checks) {
  console.info(`\n== ${label} ==`);
  const command = executable === "npm" && npmCli ? process.execPath : executable;
  const commandArgs = executable === "npm" && npmCli ? [npmCli, ...args] : args;
  const result = spawnSync(command, commandArgs, { stdio: "inherit" });
  if (result.error) {
    console.error(`${label} could not start: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${label} failed with exit code ${result.status ?? 1}.`);
    process.exit(result.status ?? 1);
  }
}

console.info("\nAll local quality-gate checks passed. Database integration tests are separate; run npm run test:integration:mongo with an isolated MongoDB replica set or npm run test:integration:postgres:all with the isolated PostgreSQL database configured.");
