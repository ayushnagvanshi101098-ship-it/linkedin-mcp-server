import { getPage } from "../../scrape/browser.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { createPendingAction } from "../../middleware/safety.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ConnectSendInput { username: string; note?: string; }

export async function handleConnectSend(
  input: ConnectSendInput, _progress: ProgressFn,
): Promise<McpToolResult> {
  if (!input.username) {
    return { content: [{ type: "text", text: "username is required." }], isError: true };
  }
  const note = (input.note ?? "").trim();
  if (note.length > 300) {
    return {
      content: [{ type: "text", text: "Note must be ≤ 300 characters (LinkedIn limit)." }],
      isError: true,
    };
  }
  const preview = [
    `Recipient: ${input.username}`,
    note ? `Note:      ${note}` : `Note:      (none)`,
  ].join("\n");
  const action = createPendingAction(
    "linkedin_connect_send",
    "high_risk",
    "SEND IT",
    preview,
    { username: input.username, note },
  );
  return {
    content: [{
      type: "text",
      text: [
        `[STAGED] Connection request ready.`,
        ``,
        preview,
        ``,
        `To send, call linkedin_confirm with id="${action.id}" keyword="SEND IT".`,
        `(Pending action expires in 5 minutes.)`,
      ].join("\n"),
    }],
  };
}

export async function executeConnectSend(
  payload: ConnectSendInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const page = await getPage();
  const url = `https://www.linkedin.com/in/${encodeURIComponent(payload.username)}/`;
  await progress("Opening profile…", 20);
  await withScrapeRetry(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));
  }, progress);

  await progress("Clicking Connect…", 50);
  // Connect button — sometimes hidden under "More" menu
  const connectBtn = 'button:has-text("Connect")';
  try {
    await page.waitForSelector(connectBtn, { timeout: 5000 });
    await page.click(connectBtn);
  } catch {
    // Try the More menu
    await page.click('button:has-text("More")');
    await page.waitForTimeout(500);
    await page.click(connectBtn);
  }

  if (payload.note && payload.note.length > 0) {
    await progress("Adding note…", 70);
    await page.click('button:has-text("Add a note")');
    const noteSel = 'textarea[name="message"], textarea#custom-message';
    await page.waitForSelector(noteSel, { timeout: 5000 });
    await page.fill(noteSel, payload.note);
  }

  await progress("Sending…", 90);
  await page.click('button:has-text("Send")');
  await page.waitForTimeout(2000);

  return {
    content: [{ type: "text", text: `[OK] Connection request sent to ${payload.username}.` }],
  };
}
