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
    const reader = req.body?.getReader();
    if (!reader) return new Response(null, { status: 400 });
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 65536) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      parts.push(value);
    }
    const parsedBody = JSON.parse(Buffer.concat(parts).toString());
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
  } catch {
    return new Response(null, { status: 400 });
  }
}
export function GET() {
  return new Response(null, { status: mcpEnabled() ? 405 : 404, headers: { Allow: "POST" } });
}
