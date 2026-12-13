import { emailSchema } from "../src/artist-schema";
import { users } from "../src/server/db/schema";
import { databaseTask } from "./database-task";

const address = emailSchema.safeParse(process.env.ADMIN_EMAIL);
if (!address.success) throw new Error("Set ADMIN_EMAIL to a valid address.");

// Provision only through the operator CLI. Never promote an existing account.
void databaseTask("Admin creation", async (db) => {
  await db.insert(users).values({
    email: address.data, name: "Admin", role: "admin", status: "active",
  });
});
