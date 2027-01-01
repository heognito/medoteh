import { defineConfig } from "drizzle-kit";

/** `npm run db:generate` で、スキーマの差分から SQL を作るための設定。 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
});
