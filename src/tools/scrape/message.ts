import { getPage } from "../../scrape/browser.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { createPendingAction } from "../../middleware/safety.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface MessageSendInput { username: string; message: string; }

export async function handleMessageSend(
  input: MessageSendInput, _progress: ProgressFn,
): Promise<McpToolResult> {
  const message = (input.message ?? "").trim();
  if (!message) {
    return { content: [{ type: "text", text: "Message body is empty." }], isError: true };
  }
  if (!input.username) {
    return { content: [{ type: "text", text: "username is required." }], isError: true };
  }
  const preview = [
    `Recipient: ${input.username}`,
    `Length:    ${message.length} chars`,
    ``,
    `Message:`,
    `---`,
    message,
    `---`,
  ].join("\n");
  const action = createPendingAction(
    "linkedin_message_send",
    "high_risk",
    "SEND IT",
    preview,
    { username: input.username, message },
  );
  return {
    content: [{
      type: "text",
      text: [
        `[STAGED] DM ready to send.`,
        ``,
        preview,
        ``,
        `To send, call linkedin_confirm with id="${action.id}" keyword="SEND IT".`,
        `(Pending action expires in 5 minutes.)`,
      ].join("\n"),
    }],
  };
}

export async function executeMessageSend(
  payload: MessageSendInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const page = await getPage();
  const url = `https://www.linkedin.com/messaging/thread/${encodeURIComponent(payload.username)}/`;
  await progress("Opening conversation…", 20);
  await withScrapeRetry(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));
  }, progress);

  await progress("Typing message…", 60);
  // LinkedIn message composer: contenteditable div with role="textbox"
  const composerSelector = 'div[role="textbox"][contenteditable="true"]';
  await page.waitForSelector(composerSelector, { timeout: 15_000 });
  await page.click(composerSelector);
  await page.fill(composerSelector, payload.message);

  await progress("Sending…", 90);
  // Send button: button with text "Send" inside the message form
  const sendBtn = 'button[type="submit"]:has-text("Send")';
  await page.click(sendBtn);
  await page.waitForTimeout(2000);

  return {
    content: [{ type: "text", text: `[OK] DM sent to ${payload.username}.` }],
  };
}
