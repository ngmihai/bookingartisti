import {issuer,mcpEnabled,scopes} from "@/server/mcp/config";
export function GET(){
 if(!mcpEnabled())return new Response(null,{status:404});
 const base=issuer()+"/oauth2/";
 return Response.json({issuer:issuer(),authorization_endpoint:base+"authorize",token_endpoint:base+"token",revocation_endpoint:base+"revoke",
   scopes_supported:scopes,grant_types_supported:["authorization_code","refresh_token"],response_types_supported:["code"],
   code_challenge_methods_supported:["S256"],token_endpoint_auth_methods_supported:["none"]});
}
