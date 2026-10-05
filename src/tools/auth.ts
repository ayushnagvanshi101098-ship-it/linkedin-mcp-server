import { getStoredToken, getProfile, startOAuthFlow } from "../api/auth.js";
import type { ToolResult } from "../types/index.js";

export async function handleAuth(): Promise<ToolResult> {
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return {
      content: [
        {
          type: "text",
          text: [
            "Missing LinkedIn credentials.",
            "",
            "Set these environment variables:",
            "  LINKEDIN_CLIENT_ID=your_client_id",
            "  LINKEDIN_CLIENT_SECRET=your_client_secret",
            "",
            "Get them from https://www.linkedin.com/developers/apps",
          ].join("\n"),
        },
      ],
    };
  }

  // Check for existing valid token
  const existingToken = getStoredToken();
  if (existingToken) {
    try {
      const profile = await getProfile(existingToken.access_token);
      const daysLeft = Math.round(
        (existingToken.expires_at - Date.now()) / (1000 * 60 * 60 * 24)
      );
      return {
        content: [
          {
            type: "text",
            text: `Already authenticated as ${profile.name}. Token expires in ${daysLeft} days.`,
          },
        ],
      };
    } catch {
      // Token invalid, proceed with new auth
    }
  }

  // Start OAuth flow
  const redirectUri = "http://localhost:8585/callback";
  try {
    const result = await startOAuthFlow(clientId, clientSecret, redirectUri);

    // If it's a URL, user needs to visit it
    if (result.startsWith("http")) {
      return {
        content: [
          {
            type: "text",
            text: [
              "Open this URL to authorize:",
              "",
              result,
              "",
              "Waiting for callback on http://localhost:8585/callback...",
            ].join("\n"),
          },
        ],
      };
    }

    // Otherwise it's a success message
    return {
      content: [{ type: "text", text: result }],
    };
  } catch (err) {
    return {
      content: [
        {
          type: "text",
          text: `Authentication failed: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }
}
