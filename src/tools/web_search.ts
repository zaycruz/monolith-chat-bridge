/**
 * `web_search` MCP tool — v1 STUB.
 *
 * Returns HTTP 501 semantics: { error: "not_implemented", provider_decision_pending: true }.
 *
 * OPEN DECISION for the CEO / product lead: which provider do we sign on for?
 *   - Brave Search API  (ToS OK for commercial; $3/1k queries; no AI-training ban; mediocre long-tail)
 *   - Tavily            (purpose-built for agent retrieval; pricey; good snippets; per-query caps)
 *   - Exa               (semantic-first; nice for research agents; weaker for freshness)
 *   - Serper / SerpAPI  (Google SERP scraping; legally gray; great coverage)
 *
 * Once picked: implement a provider-agnostic adapter in this file behind a
 * WEB_SEARCH_PROVIDER env var, keeping this tool's schema stable.
 */

export const WEB_SEARCH_TOOL_NAME = "web_search";

export const WEB_SEARCH_TOOL_SCHEMA = {
  type: "object",
  required: ["query"],
  properties: {
    query: { type: "string", description: "Search query." },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 20,
      description: "Max results. Default 10.",
    },
  },
  additionalProperties: false,
} as const;

export interface WebSearchToolInput {
  query: string;
  limit?: number;
}

export interface WebSearchToolResult {
  error: "not_implemented";
  provider_decision_pending: true;
  message: string;
}

export async function runWebSearchTool(
  _input: WebSearchToolInput,
): Promise<WebSearchToolResult> {
  return {
    error: "not_implemented",
    provider_decision_pending: true,
    message:
      "web_search is a v1 stub. Provider (Brave / Tavily / Exa / Serper) pending CEO decision. " +
      "See src/tools/web_search.ts for the adapter contract.",
  };
}
