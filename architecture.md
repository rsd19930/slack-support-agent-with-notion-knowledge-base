# Architecture

## Sequence diagram

```mermaid
sequenceDiagram
    participant User as Slack User
    participant Slack as Slack
    participant VT as Val Town Webhook
    participant API as Managed Agents API
    participant Agent as Support Agent
    participant Notion as Notion MCP

    User->>Slack: @Support Agent <question>
    Slack->>VT: app_mention event
    VT->>VT: filter (ignore bot messages, wrong channel)
    VT->>API: POST /v1/sessions (agent, env, vault_ids)
    API-->>VT: session_id
    VT->>API: POST /v1/sessions/{id}/events (user.message)
    API->>Agent: run with question as input
    Agent->>Notion: search (≤3 calls, ≤1 fetch)
    Notion-->>Agent: snippets
    Agent->>Slack: post reply (via Slack MCP)
    Slack->>User: answer in channel
```

## Components

### 1. Slack app

A standard Slack app subscribed to the `app_mention` bot event. The Request URL points to the Val Town webhook.

Required scopes:
- `app_mentions:read` — receive @-mention events
- `chat:write` — post messages
- `channels:history` — read channel messages (used by the Slack MCP, not the webhook)

### 2. Val Town webhook

A single TypeScript file ([`bridge/main.ts`](bridge/main.ts)) running as an HTTP endpoint on Val Town. Responsibilities:

- Verify and respond to Slack's `url_verification` handshake
- Filter out non-mention events
- Create a new Managed Agents session per question
- Send the question as a `user.message` event into the session
- Return a 200 to Slack within the 3-second timeout

The webhook is deliberately stateless — every question gets a fresh session. No database, no thread tracking, no persistence.

### 3. Managed Agents

Three pieces of configuration on the platform:

| Component | Purpose |
|---|---|
| **Agent** | The system prompt, model, MCP tool list |
| **Environment** | Network access policy, allowed hosts (`mcp.notion.com`, `mcp.slack.com`) |
| **Credential Vault** | OAuth tokens for Notion and Slack MCPs, attached at session creation time |

Details in [agent-config/agent-settings.md](agent-config/agent-settings.md).

### 4. MCPs

- **Notion MCP** — searches and fetches from the team's Notion workspace
- **Slack MCP** — posts replies and escalation messages

Both are hosted MCPs from Anthropic's MCP registry; auth is OAuth, with tokens stored in the Credential Vault.

## Setup

Reproducing this requires accounts on:

- [Anthropic Console](https://console.anthropic.com) (API key + Managed Agents access)
- Slack (admin of a workspace where you can install apps)
- Notion (admin of a workspace, for the Notion MCP OAuth)
- [Val Town](https://val.town) (free tier is sufficient)

### Steps

1. **Create the agent** in the Anthropic Console
   - Add Notion MCP and Slack MCP from the registry
   - Paste the system prompt from [agent-config/system-prompt.md](agent-config/system-prompt.md)
   - Pick a model (Claude Haiku 4.5 used here)
   - Note the agent ID (`agent_…`)

2. **Create an environment** with networking type "Limited" and allowed hosts `mcp.notion.com, mcp.slack.com`. Note the env ID (`env_…`).

3. **Create a credential vault**
   - Add an OAuth credential for each MCP server URL — complete the OAuth flow for both Notion and Slack
   - Attach the vault to the environment
   - Note the vault ID (`vlt_…`)

4. **Create the Slack app**
   - Bot scopes: `app_mentions:read`, `chat:write`, `channels:history`
   - Install to workspace, copy bot token and signing secret
   - `/invite @Support Agent` in the support channel and the escalations channel

5. **Deploy the Val Town bridge**
   - Paste [`bridge/main.ts`](bridge/main.ts) into a new HTTP val
   - Replace placeholder IDs (`agent_YOUR_AGENT_ID`, `env_YOUR_ENV_ID`, `vlt_YOUR_VAULT_ID`)
   - Set the `ANTHROPIC_API_KEY` environment variable
   - Save and copy the public URL

6. **Wire Slack to Val Town**
   - In the Slack app's **Event Subscriptions**, set the Request URL to the Val Town URL
   - Subscribe to bot event `app_mention`
   - Save and reinstall the app

7. **Test** — `@Support Agent <a question your knowledge base can answer>` in the support channel.

## Dead-ends I hit while building this

The valuable part of this project, honestly. Documented so the next person doesn't lose hours to the same things.

### 1. The agent only acted when manually prompted

Initial assumption: with the Slack MCP attached, the agent would automatically read incoming messages. It doesn't. The MCP only gives the agent the *ability* to read Slack — nothing on the platform polls Slack for new messages and triggers a session.

**Fix:** Build a webhook bridge that creates a session per incoming message and passes the message text directly as the session input.

### 2. Wrong SDK method path

First attempt used `client.beta.agents.sessions.create(...)` from the `@anthropic-ai/sdk` package. The correct path is `client.beta.sessions.create(...)` — no `.agents` in the middle. Eventually switched to direct `fetch()` calls to avoid SDK version drift.

### 3. MCPs failed with `mcp_authentication_failed_error` on API-created sessions

When testing from the Console UI, sessions worked fine — the platform piggybacks on the logged-in user's OAuth session. When the same agent ran via a session created through the API, the Notion and Slack MCPs failed to initialize because no credentials were available.

**Fix:** Create a Credential Vault, populate it with OAuth credentials for each MCP server URL (the URLs must match exactly), attach the vault to the environment, AND pass `vault_ids: ["vlt_…"]` in the `POST /v1/sessions` call. The vault is *not* automatically attached when a session is created via API, even if it's attached to the environment.

### 4. Wrong endpoint for sending user input

Tried `POST /v1/sessions/{id}/messages` — returned `not_found_error`.
Tried `POST /v1/beta/sessions/{id}/messages` — also `not_found_error`.

Correct endpoint: `POST /v1/sessions/{id}/events?beta=true` with body:

```json
{
  "events": [
    {
      "type": "user.message",
      "content": [{"type": "text", "text": "..."}]
    }
  ]
}
```

Managed Agents sessions are event-streamed, not message-based — the API surface reflects that.

### 5. `prompt is too long: 233601 tokens > 200000 maximum`

The agent kept calling `Notion-fetch` to pull entire Notion pages into context. After 4–5 iterations the cumulative context exceeded Haiku 4.5's 200k token window and the session terminated.

**Fix:** Tighten the system prompt with a strict research budget (max 3 searches, max 1 fetch) and a "search-first, fetch-rarely" strategy. Snippets are usually enough.

### 6. Infinite loop — the bot replying to itself

When the agent posted via the Slack MCP, that post arrived back at the webhook as a fresh `message.channels` event. The `event.bot_id` filter didn't catch it because the Slack MCP posts as the OAuth user (not as a classic bot), so Slack treats it as a regular human message.

**Fix:** Switched from `message.channels` to `app_mention` events. Now the bot only fires when explicitly tagged. This solved the loop AND filtered out non-question chatter as a side effect — the bot only runs when someone deliberately addresses it.

## Why this stack

- **Val Town over a "real" server** — for a portfolio project, a public HTTPS endpoint that comes with one click is unbeatable. No DNS, no Docker, no hosting bill.
- **Direct `fetch()` over the SDK** — the Managed Agents API is in beta and the SDK shape was changing. Direct REST calls are stable across SDK versions and easier to debug from logs.
- **`app_mention` over `message.channels`** — explicit invocation beats heuristic question-detection. Clearer for users, no loop risk.
- **Haiku 4.5 over Sonnet/Opus** — support questions are usually well-scoped lookups; Haiku is fast and cheap, and with a tight prompt the quality is more than enough.
