"use server";

import { galleryChangeSchema } from "@/gallery-schema";
import { saveSchedule } from "@/server/booking/schedules";
import { writeAudit } from "@/server/audit";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies,headers } from "next/headers";
import {symmetricDecrypt} from "better-auth/crypto";
import {mcpEnabled} from "@/server/mcp/config";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { emailSchema, extractCustomLinks, inviteSchema, profileSchema } from "@/artist-schema";
import { redirect } from "@/i18n/navigation";
import { forgetLoginRequest, inspectLoginLink, rememberLoginRequest } from "@/server/login-link";
import { auth, getActor, sendAccessLink } from "@/server/auth";
import { createArtist } from "@/server/artists";
import { revokeArtistIcsToken, rotateArtistIcsToken } from "@/server/booking/ics";
import { getDb } from "@/server/db";
import { artists, users } from "@/server/db/schema";
import { changeGallery, changePreview, saveProfile, setArtistVisibility } from "@/server/profiles";

function revalidateArtistViews() {
  revalidatePath("/[locale]/dashboard", "layout");
  revalidatePath("/[locale]/artists", "page");
  revalidatePath("/[locale]/artists/[slug]", "page");
  revalidatePath("/sitemap.xml");
  revalidatePath("/[locale]", "page");
}

export async function requestLink(form: FormData) {
  const email = emailSchema.safeParse(form.get("email"));
  if (!email.success) return "invalid";
  try {
    // Do not reveal which users exist, or whether delivery was throttled.
    const result = await sendAccessLink(email.data, await getLocale());
    if (result !== "sent") await rememberLoginRequest();
    return "checkInbox";
  } catch {
    return "failed";
  }
}

export async function openLoginLink(token: string, intent: "open" | "confirm") {
  if (typeof token !== "string" || (intent !== "open" && intent !== "confirm")) {
    return { state: "expired" } as const;
  }
  const link = await inspectLoginLink(token);
  if (!link) return { state: "expired" } as const;
  const actor = await getActor();
  const switching = Boolean(actor && actor.id !== link.accountId);
  if (intent === "open" && (!link.sameBrowser || switching)) {
    return { state: "confirm", email: link.maskedEmail, switching } as const;
  }

  try {
    await auth().api.magicLinkVerify({ headers: await headers(), query: { token } });
  } catch {
    // The link may have expired or been redeemed in another tab since inspection.
    return { state: "expired" } as const;
  }
  await forgetLoginRequest(token);
  if (mcpEnabled()) {
    const jar = await cookies();
    const resume = jar.get("ba_resume")?.value;
    if (resume) {
      jar.delete("ba_resume");
      const query = await symmetricDecrypt({ key: process.env.BETTER_AUTH_SECRET!, data: resume }).catch(() => "");
      if (query.startsWith("?")) return { state: "signedIn", resume: "/api/auth/oauth2/authorize" + query } as const;
    }
  }
  return { state: "signedIn" } as const;
}

export async function signOut() {
  await auth().api.signOut({ headers: await headers() });
  redirect({ href: "/login", locale: await getLocale() });
}

export async function changeTheme(value: string) {
  const parsed = z.enum(["light", "dark", "system"]).safeParse(value);
  const actor = await getActor();
  if (!actor || !parsed.success) return false;
  try {
    await getDb().transaction(async (tx) => {
      await tx.update(users).set({ themePreference: parsed.data, updatedAt: new Date() })
      .where(and(eq(users.id, actor.id), eq(users.status, "active")));
      await writeAudit(tx, actor, "user.theme_changed", "user", actor.id);
    });
    return true;
  } catch {
    return false;
  }
}

export async function inviteArtist(form: FormData) {
  const actor = await getActor();
  if (actor?.role !== "admin") return "forbidden";
  const parsed = inviteSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return "invalid";
  try {
    const result = await createArtist(getDb(), actor, parsed.data);
    if (result !== "created") return result;
    revalidatePath("/[locale]/dashboard", "page");
    const delivery = await sendAccessLink(parsed.data.email, parsed.data.locale, true);
    return delivery === "sent" ? "invited" : "deliveryFailed";
  } catch {
    return "failed";
  }
}

export async function resendInvite(id: string) {
  const actor = await getActor();
  if (actor?.role !== "admin" || !z.uuid().safeParse(id).success) return "forbidden";
  try {
    const [recipient] = await getDb().select({ email: users.email, locale: users.locale })
      .from(artists).innerJoin(users, eq(users.id, artists.userId))
      .where(and(eq(artists.id, id), eq(users.role, "artist"), eq(users.emailVerified, false)));
    if (!recipient) return "forbidden";
    const delivery = await sendAccessLink(recipient.email, recipient.locale, true);
    return delivery === "sent" ? "invited" : delivery;
  } catch {
    return "failed";
  }
}

export async function updateProfile(id: string, revision: number, form: FormData) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(id).success) return "forbidden";
  const input = profileSchema.safeParse({
    ...Object.fromEntries(form),
    eventTypes: form.getAll("eventTypes"),
    genres: form.getAll("genres"),
    customLinks: extractCustomLinks(form),
  });
  if (!input.success || !z.int32().nonnegative().safeParse(revision).success) return "invalid";
  const photo = form.get("photo");
  try {
    const file = photo instanceof File && photo.name ? photo : undefined;
    const result = await saveProfile(getDb(), actor, id, revision, input.data, file);
    if (result === "saved") revalidateArtistViews();
    return result;
  } catch {
    return "failed";
  }
}

export async function toggleArtistVisibility(id: string, revision: number, isPublic: boolean) {
  const actor = await getActor();
  if (actor?.role !== "admin" || !z.uuid().safeParse(id).success) return "forbidden";
  if (!z.int32().nonnegative().safeParse(revision).success || typeof isPublic !== "boolean") return "invalid";
  try {
    const result = await setArtistVisibility(getDb(), actor, id, revision, isPublic);
    if (result === "saved") revalidateArtistViews();
    return result;
  } catch {
    return "failed";
  }
}

export async function rotateIcsTokenAction(artistId: string) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(artistId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  try {
    const result = await rotateArtistIcsToken(getDb(), actor, artistId, {
      requestId: crypto.randomUUID(),
    });
    if (result.ok) revalidatePath("/[locale]/dashboard/[id]", "page");
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function revokeIcsTokenAction(artistId: string) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(artistId).success) {
    return { ok: false as const, code: "forbidden" as const };
  }
  try {
    const result = await revokeArtistIcsToken(getDb(), actor, artistId, {
      requestId: crypto.randomUUID(),
    });
    if (result.ok) revalidatePath("/[locale]/dashboard/[id]", "page");
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function galleryAction(id:string, revision:number, form:FormData) {
  const actor=await getActor();
  if(!actor || !z.uuid().safeParse(id).success || !Number.isSafeInteger(revision))return false;
  const parsed = galleryChangeSchema.safeParse({...Object.fromEntries(form), file:form.get("photo")});
  if (!parsed.success) return false;
  try {
    const ok=await changeGallery(getDb(),actor,id,revision,parsed.data);
    if(ok)revalidateArtistViews();
    return ok;
  }catch{return false;}
}

export async function previewAction(id: string, revision: number, form: FormData) {
  const actor = await getActor();
  if (!actor || !z.uuid().safeParse(id).success || !Number.isSafeInteger(revision)) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const action = form.get("action");
  const file = form.get("preview");
  const change =
    action === "set" && file instanceof File && file.size > 0
      ? ({ action: "set", file } as const)
      : action === "remove"
        ? ({ action: "remove" } as const)
        : null;
  if (!change) return { ok: false as const, code: "invalidPreview" as const };
  try {
    const result = await changePreview(getDb(), actor, id, revision, change);
    if (result.ok) revalidateArtistViews();
    return result;
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function saveHoursAction(id:string, raw:unknown) {
  const actor=await getActor();
  if(!actor || !z.uuid().safeParse(id).success)return false;
  try{
    const ok=await saveSchedule(getDb(),actor,id,raw);
    if(ok)revalidateArtistViews();
    return ok;
  }catch{return false;}
}
