import { NextResponse } from "next/server";
import { symmetricEncrypt } from "better-auth/crypto";
import { auth, getActor } from "@/server/auth";
import { appOrigin } from "@/server/config";
import { mcpEnabled, resource, scopes } from "@/server/mcp/config";
import { connectAgency } from "@/server/mcp/access";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

async function oauth(req: Request, ctx: RouteContext<"/api/auth/oauth2/[endpoint]">) {
  const { endpoint } = await ctx.params;
  if (
    !mcpEnabled() ||
    !(req.method === "GET" ? ["authorize"] : ["consent", "token", "revoke"]).includes(endpoint)
  )
    return new Response(null, { status: 404 });
  const deny = () => Response.json({ error: "invalid_request" }, { status: 400 });
  if (!(await consumeLimit("oauth", requestAddress(req.headers), 60, 60)).allowed)
    return new Response(null, { status: 429 });
  try {
    if (endpoint === "token" || endpoint === "revoke") return await auth().handler(req);
    const actor = await getActor();
    if (!actor) {
      if (endpoint !== "authorize") return deny();
      const query = new URL(req.url).search;
      if (query.length > 1600) return deny();
      const response = NextResponse.redirect(appOrigin() + "/login");
      const value = await symmetricEncrypt({ key: process.env.BETTER_AUTH_SECRET!, data: query });
      response.cookies.set("ba_resume", value, {
        httpOnly: true,
        secure: appOrigin().startsWith("https:"),
        sameSite: "lax",
        maxAge: 600,
        path: "/",
      });
      return response;
    }
    if (actor.role !== "admin") return new Response(null, { status: 403 });
    const consent = endpoint === "consent";
    if (consent && req.headers.get("origin") !== appOrigin()) return deny();
    const body = consent ? await req.clone().json() : null;
    if (
      consent &&
      (!body?.oauth_query ||
        !(await verifyOAuthQueryParams(body.oauth_query, process.env.BETTER_AUTH_SECRET!)))
    )
      return deny();
    const query = consent ? new URLSearchParams(body.oauth_query) : new URL(req.url).searchParams;
    const requested = (query.get("scope") ?? "").split(" ");
    const clientId = query.get("client_id");
    if (
      !clientId ||
      !requested.includes("agency:read") ||
      requested.some((s) => !scopes.includes(s)) ||
      query.get("resource") !== resource() ||
      query.getAll("resource").length !== 1 ||
      query.get("code_challenge_method") !== "S256" ||
      !query.get("code_challenge") ||
      body?.scope
    )
      return deny();
    const response = await auth().handler(req);
    if (consent && body.accept === true && response.ok) await connectAgency(actor, clientId, requested);
    return response;
  } catch {
    return deny();
  }
}
export { oauth as GET, oauth as POST };
