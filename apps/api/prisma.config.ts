import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // An empty value fails closed for migration commands when no local
    // PostgreSQL URL is configured. Client generation/schema validation need
    // no live database connection.
    url: process.env.DATABASE_URL ?? "",
  },
});
