import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Empty during `prisma generate`, which does not need a database.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
