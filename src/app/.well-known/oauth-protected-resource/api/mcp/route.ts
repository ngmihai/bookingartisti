import {issuer,mcpEnabled,resource,scopes} from "@/server/mcp/config";
export function GET(){
 if(!mcpEnabled())return new Response(null,{status:404});
 return Response.json({resource:resource(),authorization_servers:[issuer()],scopes_supported:scopes,bearer_methods_supported:["header"]});
}
