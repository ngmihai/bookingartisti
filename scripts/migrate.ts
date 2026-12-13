import { migrate } from "drizzle-orm/postgres-js/migrator";
import { databaseTask } from "./database-task";

void databaseTask("Migration", (db) => migrate(db, { migrationsFolder: "./drizzle" }));
