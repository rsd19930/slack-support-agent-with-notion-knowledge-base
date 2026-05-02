// Slack → Claude Managed Agents webhook bridge
//
// Deployed as a Val Town HTTP val. Receives Slack `app_mention` events,
// creates a fresh Managed Agents session per question, and feeds the
// question into the session as a user.message event.
//
// Setup:
//   1. Set the ANTHROPIC_API_KEY environment variable in Val Town.
//   2. Replace the AGENT_ID, ENV_ID, and VAULT_ID placeholders below.
//   3. Save the val and copy its public URL.
//   4. In your Slack app's Event Subscriptions, set the Request URL to
//      that URL and subscribe to the `app_mention` bot event.

const ANTHROPIC_API = "https://api.anthropic.com/v1";

const HEADERS = {
  "content-type": "application/json",
  "anthropic-version": "2023-06-01",
  "anthropic-beta": "managed-agents-2026-04-01",
  "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
};

// --- Replace these with your own IDs from the Anthropic Console ---
const AGENT_ID = "agent_YOUR_AGENT_ID";
const ENV_ID = "env_YOUR_ENV_ID";
const VAULT_ID = "vlt_YOUR_VAULT_ID";
// -------------------------------------------------------------------

export default async function (req: Request) {
  // Health check for browser visits / Val Town preview
  if (req.method !== "POST") {
    return new Response("Slack bridge is alive. POST only.");
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  // Slack URL verification handshake (one-time, when adding the URL)
  if (body.type === "url_verification") {
    return Response.json({ challenge: body.challenge });
  }

  const event = body.event;

  // Only act on direct mentions of the bot. Using `app_mention` (rather than
  // `message.channels`) prevents two classes of bug at once:
  //   1. The bot replying to its own messages (Slack MCP posts arrive as
  //      regular messages, indistinguishable from human ones).
  //   2. The bot firing on every casual remark in the channel.
  if (!event || event.type !== "app_mention") {
    return new Response("ok");
  }

  // Fire and forget — Slack needs a 200 response within 3 seconds, but
  // creating the session and sending the event takes longer than that.
  (async () => {
    try {
      // 1. Create a session bound to the agent, environment, and vault.
      //    The vault MUST be passed explicitly here — it is not auto-attached
      //    on API-created sessions even if attached to the environment.
      const sessionRes = await fetch(`${ANTHROPIC_API}/sessions`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          agent: AGENT_ID,
          environment_id: ENV_ID,
          vault_ids: [VAULT_ID],
        }),
      });
      const session = await sessionRes.json();
      if (!sessionRes.ok) {
        console.error("Session create failed:", session);
        return;
      }
      console.log("Session created:", session.id);

      // 2. Send the Slack question as a user.message event into the session.
      //    Endpoint is /v1/sessions/{id}/events?beta=true — managed agents
      //    sessions are event-streamed, not message-based.
      const evtRes = await fetch(
        `${ANTHROPIC_API}/sessions/${session.id}/events?beta=true`,
        {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({
            events: [
              {
                type: "user.message",
                content: [
                  {
                    type: "text",
                    text:
                      `New Slack question in #${event.channel} from <@${event.user}>:\n\n` +
                      `"${event.text}"\n\n` +
                      `Answer it per your instructions.`,
                  },
                ],
              },
            ],
          }),
        },
      );
      const evtBody = await evtRes.json();
      if (!evtRes.ok) console.error("Event send failed:", evtBody);
      else console.log("Event sent OK");
    } catch (e) {
      console.error("Bridge error:", e);
    }
  })();

  return new Response("ok");
}
