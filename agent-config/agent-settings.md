# Agent settings

Reference for how the agent, environment, and credential vault are configured on the Anthropic Console.

## Agent

| Setting | Value |
|---|---|
| Name | Support Agent |
| Model | `claude-haiku-4-5-20251001` |
| System prompt | See [system-prompt.md](system-prompt.md) |
| MCP servers | Notion (OAuth), Slack (OAuth) |

### MCP servers

Both MCPs are added from Anthropic's hosted MCP registry (not self-hosted). The agent uses these tool names:

- `Notion-search` — keyword search across the connected Notion workspace
- `Notion-fetch` — pull the full content of a specific Notion page
- `Slack Send Message` — post a message to a channel
- `Slack Read Channel`, `Slack Search Channels` — used occasionally by the agent for context (e.g. finding the escalations channel ID)

## Environment

| Setting | Value |
|---|---|
| Name | support-agent-env |
| Type | Cloud |
| Networking | Limited |
| Allow MCP server network access | On |
| Allow package manager network access | Off |
| Allowed hosts | `mcp.notion.com, mcp.slack.com` |

The networking restriction is belt-and-suspenders — the agent has no reason to reach the open internet, so the environment doesn't allow it.

## Credential vault

| Setting | Value |
|---|---|
| Name | Support Agent Vault 2 |
| Status | Active |
| Attached to | support-agent-env |

### Credentials

| Name | Type | MCP server URL |
|---|---|---|
| Slack | OAuth | `https://mcp.slack.com/...` |
| Notion | OAuth | `https://mcp.notion.com/...` |

### Why the vault matters

When you create a session via the Console UI, the platform piggybacks on your logged-in browser session for OAuth. When you create a session via the API (which is what the Val Town bridge does), there is no logged-in user — the session has to draw credentials from a vault.

Two non-obvious requirements:

1. The MCP server URL in each vault credential must **match the URL on the agent's MCP configuration character-for-character.** Mismatch = `mcp_authentication_failed_error`.
2. The vault must be **explicitly passed in the create-session API call** as `vault_ids: ["vlt_..."]`. Attaching the vault to the environment is not enough on its own — that only makes the vault discoverable, not auto-attached.

## Slack app

| Setting | Value |
|---|---|
| App name | Support Agent |
| Bot scopes | `app_mentions:read`, `chat:write`, `channels:history` |
| Event subscriptions | `app_mention` (bot event) |
| Request URL | Val Town webhook URL |

The bot is invited to two channels:
- `#claude-managed-agents-testing` — customer-facing, where it replies
- `#claude-escalations` — internal, where it posts handoffs

## Models considered

| Model | Trade-off |
|---|---|
| **Claude Haiku 4.5** ✅ chosen | Fast, cheap, 200k context. Sufficient for scoped support questions when the system prompt enforces a tight research budget. |
| Claude Sonnet 4.6 | Larger context, better at following complex instructions. Worth switching to if questions get more open-ended or context-heavy. |
| Claude Opus 4.7 | Overkill for this use case. Reserve for harder reasoning tasks. |
