import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openApiDocument } from "./document.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../");
const outputPath = resolve(repositoryRoot, "docs/architecture/openapi.json");
writeFileSync(outputPath, `${JSON.stringify(openApiDocument, null, 2)}\n`, "utf8");
console.info(`Generated ${outputPath}`);
