import { sql } from "drizzle-orm";
import { databaseTask } from "./database-task";
void databaseTask("Reindex", async (db) => {
  await db.execute(sql`select ba_reindex(id) from artists`);
});
