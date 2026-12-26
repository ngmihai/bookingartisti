import { createHash, randomBytes } from "node:crypto";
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
  const list = await call("tools/list", {});
  expect(list.status(), "tools").toBe(200);
  const tools = (await list.json()).result?.tools;
  expect(Array.isArray(tools)).toBe(true);
  const summary = await call("tools/call", { name: "get_agency_summary", arguments: {} });
  expect((await summary.json()).result?.isError).toBeFalsy();
  await page.goto("/en/dashboard/agency");
  await page.getByRole("button", { name: "Revoke access" }).click();
  await expect.poll(async () => (await call("tools/list", {})).status()).toBe(401);
  await page.goto("/en/dashboard");
}
