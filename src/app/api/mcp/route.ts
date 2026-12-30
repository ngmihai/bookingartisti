import { readJson } from "@/server/json-request";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticate } from "@/server/mcp/access";
import { agencyServer } from "@/server/mcp/server";
import { mcpEnabled } from "@/server/mcp/config";
import { appOrigin } from "@/server/config";
import { consumeLimit, requestAddress } from "@/server/rate-limit";

export const runtime = "nodejs";
export async function POST(req: Request) {
  if (!mcpEnabled()) return new Response(null, { status: 404 });
  const origin = req.headers.get("origin");
  if (origin && origin !== appOrigin()) return new Response(null, { status: 403 });
  try {
    if (!(await consumeLimit("mcp", requestAddress(req.headers), 180, 60)).allowed)
      return new Response(null, { status: 429 });
    const principal = await authenticate(req.headers.get("authorization"));
    if (!principal)
      return new Response(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": `Bearer resource_metadata="${appOrigin()}/.well-known/oauth-protected-resource/api/mcp", scope="agency:read"`,
        },
      });
    const parsedBody = await readJson(req, 65536);
    if (Array.isArray(parsedBody)) return new Response(null, { status: 400 });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = agencyServer(principal);
    await server.connect(transport);
    try {
      const result = await transport.handleRequest(req, { parsedBody });
      result.headers.set("Cache-Control", "no-store");
      return result;
    } finally {
      await server.close();
    }
  } catch (error) {
    return new Response(null, { status: error instanceof RangeError ? 413 : 400 });
  }
}
export function GET() {
  return new Response(null, { status: mcpEnabled() ? 405 : 404, headers: { Allow: "POST" } });
}
