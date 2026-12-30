import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, type Page, type APIRequestContext } from "@playwright/test";

export async function checkAgency(page: Page, client: APIRequestContext) {
  const browser = page.request;
  const origin = "http://localhost:3100",
    resource = origin + "/api/mcp";
  const client_id = "bookingartisti-chatgpt",
    redirect_uri = "https://example.invalid/return";
  const code_verifier = randomBytes(48).toString("base64url");
  const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
  const params = {
    client_id,
    redirect_uri,
    resource,
    code_challenge,
    code_challenge_method: "S256",
    state: randomBytes(20).toString("hex"),
    response_type: "code",
    scope: "agency:read agency:propose offline_access",
  };
  const metadata = await client.get("/.well-known/oauth-protected-resource/api/mcp");
  expect((await metadata.json()).resource).toBe(resource);
  const authorization = await client.get("/.well-known/oauth-authorization-server/api/auth");
  expect((await authorization.json()).code_challenge_methods_supported).toEqual(["S256"]);
  const denied = await browser.post(resource, { data: {} });
  expect(denied.status()).toBe(401);
  const bad = await browser.get("/api/auth/oauth2/authorize", {
    maxRedirects: 0,
    params: { ...params, code_challenge_method: "plain" },
  });
  expect(bad.status()).toBe(400);
  const begin = await browser.get("/api/auth/oauth2/authorize", {
    maxRedirects: 0,
    params,
    headers: { accept: "text/html" },
  });
  expect(begin.status()).toBe(302);
  const next = new URL(begin.headers().location, origin);
  expect(next.pathname).toBe("/dashboard/agency");
  const approve = await browser.post("/api/auth/oauth2/consent", {
    headers: { origin, referer: origin + "/dashboard/agency", "sec-fetch-site": "same-origin" },
    data: { accept: true, oauth_query: next.search.slice(1) },
  });
  expect(approve.status(), "consent").toBe(200);
  const target = new URL((await approve.json()).url, origin);
  expect(target.origin).toBe("https://example.invalid");
  const code = target.searchParams.get("code");
  if (!code) throw new Error("Missing code");
  const exchange = await client.post("/api/auth/oauth2/token", {
    form: { grant_type: "authorization_code", code, client_id, redirect_uri, resource, code_verifier },
  });
  expect(exchange.status(), "exchange").toBe(200);
  const access = (await exchange.json()).access_token;
  const call = (method: string, params: object) =>
    client.post(resource, {
      headers: { authorization: "Bearer " + access, accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method, params },
    });
  const initialized = await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "local-test", version: "1" },
  });
  expect((await initialized.json()).result?.serverInfo?.name).toBe("bookingartisti");
  const list = await call("tools/list", {});
  expect(list.status(), "tools").toBe(200);
  const tools = (await list.json()).result?.tools;
  expect(Array.isArray(tools)).toBe(true);
  const summary = await call("tools/call", { name: "get_agency_summary", arguments: {} });
  expect((await summary.json()).result?.isError).toBeFalsy();
  if (process.env.MCP_WRITES_ENABLED === "true") {
    expect(tools).toHaveLength(19);
    const get = async (name: string, args: object) => {
      const response = await call("tools/call", { name, arguments: args });
      const { result } = await response.json();
      return result?.isError ? null : JSON.parse(result.content[0].text);
    };
    const artist = await get("get_artist_profile", { slug: "demo-ecou" });
    const proposal = {
      idempotency_key: randomUUID(),
      reason: "Review profile tagline",
      change: {
        artistId: artist.id,
        revision: artist.profileRevision,
        patch: { taglineEn: "Songs for friends" },
      },
    };
    const first = await get("update_artist_profile", proposal);
    expect(first?.status).toBe("pending");
    expect((await get("update_artist_profile", proposal))?.proposalId).toBe(first.proposalId);
    expect(await get("update_artist_profile", { ...proposal, reason: "Different request" })).toBeNull();
    expect((await get("get_artist_profile", { slug: "demo-ecou" })).profileRevision).toBe(
      artist.profileRevision,
    );
    await page.goto("/en/dashboard/agency");
    await page.getByRole("button", { name: "Approve and apply" }).click();
    await expect(page.getByText("Change applied.")).toBeVisible();
    expect((await get("update_artist_profile", proposal))?.status).toBe("approved");
    const updated = await get("get_artist_profile", { slug: "demo-ecou" });
    expect(updated.profileRevision).toBe(artist.profileRevision + 1);
    expect(updated.name).toBe(artist.name);
    expect(updated.artistType).toBe(artist.artistType);
    expect(updated.city).toBe(artist.city);
    expect(await get("update_artist_profile", { ...proposal, idempotency_key: randomUUID() })).toBeNull();
  }
  await page.goto("/en/dashboard/agency");
  await page.getByRole("button", { name: "Revoke access" }).click();
  await expect.poll(async () => (await call("tools/list", {})).status()).toBe(401);
  await page.goto("/en/dashboard");
}
