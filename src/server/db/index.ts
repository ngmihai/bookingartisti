import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL before connecting to Postgres.");

  const client = postgres(url, { onnotice: () => {} });
  return drizzle(client, { schema, casing: "snake_case" });
}

export type Database = ReturnType<typeof connect>;

// Share a pool between requests, including across development hot reloads.
const globalDb = globalThis as typeof globalThis & { bookingDb?: Database };

export function getDb() {
  return globalDb.bookingDb ??= connect();
}
