import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import * as crypto from "node:crypto";
import { getConfig } from "../config.js";

const TOKEN_FILE = path.join(
  process.env.HOME || "~",
  ".linkedin-mcp-tokens.json"
);

export interface TokenData {
  access_token: string;
  expires_at: number;
  refresh_token?: string;
}

export interface LinkedInProfile {
  sub: string;
  name: string;
  email?: string;
}

export function getStoredToken(): TokenData | null {
  try {
    if (!fs.existsSync(TOKEN_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf-8"));
    if (data.expires_at && Date.now() > data.expires_at) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveToken(token: TokenData): void {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(token, null, 2), {
    mode: 0o600,
  });
}

export async function startOAuthFlow(
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<string> {
  const config = getConfig();
  const scopes = config.scopes.join(" ");
  const state = crypto.randomUUID();

  const authUrl =
    `https://www.linkedin.com/oauth/v2/authorization?` +
    `response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(scopes)}&state=${state}`;

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      if (!req.url?.startsWith("/callback")) return;

      const url = new URL(req.url, `http://localhost:8585`);
      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");
      const error = url.searchParams.get("error");

      // CSRF state validation
      if (returnedState !== state) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end(
          "<html><body><h1>Authorization failed</h1><p>State mismatch — possible CSRF attack. You can close this tab.</p></body></html>"
        );
        server.close();
        reject(new Error("OAuth state mismatch — possible CSRF attack"));
        return;
      }

      if (error || !code) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end(
          "<html><body><h1>Authorization failed</h1><p>You can close this tab.</p></body></html>"
        );
        server.close();
        reject(new Error(`OAuth error: ${error || "no code received"}`));
        return;
      }

      try {
        const tokenResponse = await fetch(
          "https://www.linkedin.com/oauth/v2/accessToken",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: redirectUri,
              client_id: clientId,
              client_secret: clientSecret,
            }),
          }
        );

        const tokenData = await tokenResponse.json();

        if (!tokenData.access_token) {
          throw new Error(
            `Token exchange failed: ${JSON.stringify(tokenData)}`
          );
        }

        const token: TokenData = {
          access_token: tokenData.access_token,
          expires_at: Date.now() + tokenData.expires_in * 1000,
          refresh_token: tokenData.refresh_token,
        };

        saveToken(token);

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          "<html><body style='font-family:system-ui;text-align:center;padding:60px'>" +
            "<h1>Connected to LinkedIn!</h1>" +
            "<p>You can close this tab and go back to Claude Code.</p>" +
            "</body></html>"
        );

        server.close();
        resolve("Authentication successful! Token saved.");
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/html" });
        res.end(
          "<html><body><h1>Error</h1><p>Token exchange failed.</p></body></html>"
        );
        server.close();
        reject(err);
      }
    });

    // Port-in-use detection
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        reject(
          new Error(
            "Port 8585 is already in use. Close whatever is using it and try again."
          )
        );
      } else {
        reject(err);
      }
    });

    server.listen(8585, () => {
      resolve(authUrl);
    });

    // 2-minute timeout
    setTimeout(() => {
      server.close();
      reject(new Error("OAuth timed out after 2 minutes"));
    }, 120000);
  });
}

export async function getProfile(
  accessToken: string
): Promise<LinkedInProfile> {
  const res = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new Error(
      `Failed to get profile: ${res.status} ${await res.text()}`
    );
  }

  return res.json() as Promise<LinkedInProfile>;
}

export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<TokenData | null> {
  try {
    const res = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    if (!res.ok) return null;
    const data = await res.json() as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!data.access_token || !data.expires_in) return null;

    const token: TokenData = {
      access_token: data.access_token,
      expires_at: Date.now() + data.expires_in * 1000,
      refresh_token: data.refresh_token || refreshToken,
    };
    saveToken(token);
    return token;
  } catch {
    return null;
  }
}
