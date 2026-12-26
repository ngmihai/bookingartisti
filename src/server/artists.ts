import { writeAudit } from "./audit";
import { and, asc, eq } from "drizzle-orm";
import type { InviteInput } from "../artist-schema";
import type { Database } from "./db";
import { artistMedia, artists, artistSettings, users } from "./db/schema";

export type Actor = Pick<typeof users.$inferSelect, "id" | "role">;

export function artistScope(actor: Actor, artistId: string) {
  return and(eq(artists.id, artistId), actor.role === "admin" ? undefined : eq(artists.userId, actor.id));
}

export async function listArtists(db: Database, actor: Actor) {
  if (actor.role !== "admin") return [];
  return db.select({
    id: artists.id, displayName: artists.displayName, slug: artists.slug,
    isPublic: artists.isPublic, verified: users.emailVerified,
    photoId: artists.profileImageId, altText: artistMedia.altText,
  }).from(artists)
    .innerJoin(users, eq(users.id, artists.userId))
    .leftJoin(artistMedia, and(eq(artists.profileImageId, artistMedia.id), eq(artistMedia.artistId, artists.id)))
    .orderBy(asc(artists.displayName));
}

export async function createArtist(db: Database, actor: Actor, input: InviteInput) {
  if (actor.role !== "admin") return "forbidden";
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({
        email: input.email, name: input.displayName, locale: input.locale,
        role: "artist", status: "active",
      }).returning({ id: users.id });
      const [artist] = await tx.insert(artists).values({
        userId: user.id, displayName: input.displayName, slug: input.slug,
        createdBy: actor.id, isPublic: false,
      }).returning({ id: artists.id });
      await tx.insert(artistSettings).values({ artistId: artist.id });
      await writeAudit(tx, actor, "artist.created", "artist", artist.id);
    });
    return "created";
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "23505") return "duplicate";
    throw error;
  }
}
