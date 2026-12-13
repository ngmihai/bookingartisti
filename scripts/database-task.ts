import { connect, type Database } from "../src/server/db";

export async function databaseTask(name: string, run: (db: Database) => Promise<void>) {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required.");
    process.exitCode = 1;
    return;
  }

  try {
    const db = connect();
    try {
      await run(db);
      console.log(`${name} complete.`);
    } finally {
      await db.$client.end();
    }
  } catch (error) {
    // Drizzle errors include bound parameters. Only surface the database error code.
    const cause = error instanceof Error && error.cause ? error.cause : error;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
    console.error(`${name} failed${code ? ` (${code})` : ""}. Check DATABASE_URL and database state.`);
    process.exitCode = 1;
  }
}
