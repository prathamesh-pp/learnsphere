import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateOpenApiDocument, openApiDocument } from "./document.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../");
const artifactPath = resolve(repositoryRoot, "docs/architecture/openapi.json");
const errors = validateOpenApiDocument();
const expected = `${JSON.stringify(openApiDocument, null, 2)}\n`;
try {
  if (readFileSync(artifactPath, "utf8") !== expected) errors.push("Generated OpenAPI artifact is stale; run npm run openapi:generate.");
} catch {
  errors.push("Generated OpenAPI artifact is missing; run npm run openapi:generate.");
}
if (errors.length) {
  for (const error of errors) console.error(error);
  process.exitCode = 1;
} else {
  const pathCount = Object.keys(openApiDocument.paths).length;
  const operationCount = Object.values(openApiDocument.paths).reduce((total, item) => total + Object.keys(item).filter((key) => key !== "servers").length, 0);
  console.info(`OpenAPI ${openApiDocument.openapi}: ${pathCount} paths, ${operationCount} operations validated.`);
}
