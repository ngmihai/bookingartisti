import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { users } from "../src/server/db/schema";
import { importWordPressExport } from "../src/server/migration/wordpress";
import { databaseTask } from "./database-task";

const args = process.argv.slice(2);
const fileArg = args.find((a) => a.startsWith("--file="))?.slice("--file=".length);
const dryRun = args.includes("--dry-run");

if (!fileArg) {
  console.error("Usage: npm run import:wp -- --file=path/to/export.json [--dry-run]");
  process.exit(1);
}

void databaseTask("WordPress import", async (db) => {
  const [admin] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.role, "admin"), eq(users.status, "active")))
    .limit(1);
  if (!admin) {
    throw new Error("An active admin user is required before importing (run npm run admin:create first).");
  }
  const raw = JSON.parse(await readFile(fileArg, "utf8")) as unknown;
  const summary = await importWordPressExport(db, raw, { adminId: admin.id, dryRun });
  console.log(JSON.stringify(summary, null, 2));
});
