import { appOrigin } from "../config";
export const mcpEnabled = () => process.env.MCP_ENABLED === "true";
export const writesEnabled = () => mcpEnabled() && process.env.MCP_WRITES_ENABLED === "true";
export const resource = () => appOrigin() + "/api/mcp";
export const scopes = ["agency:read", "agency:propose", "offline_access"];
export const issuer = () => appOrigin() + "/api/auth";
