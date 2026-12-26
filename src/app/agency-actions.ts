"use server";
import { z } from "zod";
import { getActor } from "@/server/auth";
import { decide } from "@/server/mcp/proposals";

export async function reviewAction(_: ReviewResult, form: FormData): Promise<ReviewResult> {
  const actor = await getActor();
  if (actor?.role !== "admin") return { status: "failed" };
  try {
    const { id, digest, decision, ...fields } = Object.fromEntries(form);
    const result = await decide(
      actor,
      z.uuid().parse(id),
      z.string().length(64).parse(digest),
      z.enum(["approve", "reject"]).parse(decision) === "approve",
      fields,
    );
    return { status: result.status === "approved" ? "approved" : "rejected", shareUrl: result.shareUrl };
  } catch {
    return { status: "failed" };
  }
}
export type ReviewResult = { status: "idle" | "failed" | "approved" | "rejected"; shareUrl?: string };
