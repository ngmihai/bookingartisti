import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { ScheduleEditor } from "@/components/schedule-editor";
import { loadArtistSchedule } from "@/server/booking/schedules";
import { CalendarSyncCard } from "@/components/calendar-sync-card";
import { ProfileForm } from "@/components/profile-form";
import { Link, redirect } from "@/i18n/navigation";
import { listEventTypes } from "@/server/booking/queries";
import { getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { loadProfile } from "@/server/profiles";

export default async function ProfilePage({ params }: PageProps<"/[locale]/dashboard/[id]">) {
  const actor = await getActor();
  const locale = await getLocale();
  if (!actor) return redirect({ locale, href: "/login" });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const profile = await loadProfile(getDb(), actor, id, locale);
  if (!profile) notFound();
  const schedule=await loadArtistSchedule(getDb(), actor, id);
  const t = await getTranslations("Portal");
  return (
    <>
      {actor.role === "admin" && <Link className="text-link mb-5 self-start" href="/dashboard">← {t("roster")}</Link>}
      <ProfileForm eventTypes={await listEventTypes(getDb(), locale)} key={profile.id} profile={profile} canPublish={actor.role === "admin"} />
      {schedule && <ScheduleEditor id={id} schedule={schedule}/>}
      <CalendarSyncCard artistId={profile.id} initialHasToken={profile.hasIcsToken} />
    </>
  );
}
