# Claude Slack Support Agent

An autonomous customer support agent that listens to a Slack channel, researches answers in a Notion knowledge base, and replies — or escalates to humans when it can't answer with confidence.

Built on **Anthropic's Claude Managed Agents** platform, with a lightweight Val Town webhook bridging Slack to the agent.

## Demo

![Support Agent answering questions in Slack](slackbot.png)

The agent in action in `#claude-managed-agents-testing`: it answers product questions with a direct answer, a bolded key insight, and a source link to the relevant Notion page. When the knowledge base doesn't have a confident answer (the Meesho question above), it escalates to a human teammate instead of guessing.

## What it does

- Listens for `@Support Agent` mentions in a designated Slack channel
- Searches the team's Notion workspace for relevant docs
- Replies in-channel with a direct answer + source link
- If confidence is low, escalates to an internal channel with a structured handoff message
- Runs fully autonomously — no human prompting required

## Architecture at a glance

```
Slack message  →  Val Town webhook  →  Managed Agents API  →  Agent loop
                                                                  ↓
                                                       Notion MCP + Slack MCP
                                                                  ↓
                                                          Reply in Slack
```

See [architecture.md](architecture.md) for the full sequence diagram, setup steps, and the dead-ends I hit while building this.

## Tech stack

- **Claude Managed Agents** — agent runtime, session management, MCP tooling
- **Claude Haiku 4.5** — model (good cost/quality trade-off for support)
- **Notion MCP** — knowledge base access
- **Slack MCP** — reading and posting messages
- **Val Town** — serverless webhook bridge (one TypeScript file, ~50 lines)
- **Slack Events API** — `app_mention` subscription

## How it works

1. A team member tags `@Support Agent` in the support channel with a question.
2. Slack sends an `app_mention` event to the Val Town webhook.
3. The webhook calls the Managed Agents API to:
   - Create a new session bound to the agent + environment + credential vault
   - Send the question as a `user.message` event into that session
4. The agent runs its system prompt:
   - Searches Notion (max 3 searches, 1 fetch — strict budget to avoid context overflow)
   - Either posts an answer with source link, or escalates
5. Reply lands back in Slack via the Slack MCP.

### Inside a session

![Managed Agents session view showing the agent's tool calls and final answer](claude-managed-agents.png)

The Anthropic Console's session view shows exactly what the agent did for one PhonePe-behavior question: received the Slack message, ran a few targeted `Notion-search` calls, fetched the one page that looked promising, then posted the answer back to Slack — all in ~33 seconds, well under the research budget set in the system prompt.

## Files

- [`bridge/main.ts`](bridge/main.ts) — Val Town webhook handler
- [`agent-config/system-prompt.md`](agent-config/system-prompt.md) — agent instructions
- [`agent-config/agent-settings.md`](agent-config/agent-settings.md) — model, MCP, vault, environment configuration

## Setup

This is a portfolio project. Reproducing it requires accounts on Anthropic Console, Slack, Notion, and Val Town, plus the corresponding API credentials. Full setup steps are in [architecture.md](architecture.md#setup).

## Lessons learned

- **API-triggered sessions are headless.** Credential vaults must be pre-populated and explicitly attached via `vault_ids` in the create-session call. OAuth flows that work in the Console UI silently fail when invoked via API.
- **Loop prevention matters.** Slack MCP posts are indistinguishable from human messages unless you filter by user ID or — better — switch to `app_mention` events so the bot only fires when explicitly tagged.
- **Context budget is real.** Without strict limits on tool calls in the system prompt, repeated `Notion-fetch` calls can blow past a 200k token window in 4–5 iterations and terminate the session.
- **Search > fetch.** For knowledge bases, snippet-based search results almost always beat fetching whole pages.
- **API documentation moves fast.** The endpoint to send a user message into a session is `POST /v1/sessions/{id}/events?beta=true` with a `user.message` event — not the `/messages` path that intuition suggests.

## Status

Working. Built as a learning project to explore Claude's Managed Agents platform end-to-end — from API calls to credential management to prompt engineering for context efficiency.
