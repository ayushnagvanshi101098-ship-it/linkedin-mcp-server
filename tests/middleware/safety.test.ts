import { describe, it, expect } from "vitest";
import {
  getToolTier,
  getRequiredKeyword,
  createPendingAction,
  getPendingAction,
  confirmAction,
  BYPASS_KEYWORD,
} from "../../src/middleware/safety.js";

describe("Tool tier classification", () => {
  it("classifies system tools", () => {
    expect(getToolTier("linkedin_auth")).toBe("system");
    expect(getToolTier("linkedin_confirm")).toBe("system");
  });

  it("classifies read-only tools", () => {
    expect(getToolTier("linkedin_status")).toBe("read_only");
    expect(getToolTier("linkedin_drafts_list")).toBe("read_only");
    expect(getToolTier("linkedin_drafts_get")).toBe("read_only");
    expect(getToolTier("linkedin_posts_history")).toBe("read_only");
    expect(getToolTier("linkedin_schedule_list")).toBe("read_only");
  });

  it("classifies low-risk tools", () => {
    expect(getToolTier("linkedin_drafts_save")).toBe("low_risk");
    expect(getToolTier("linkedin_drafts_delete")).toBe("low_risk");
    expect(getToolTier("linkedin_schedule_add")).toBe("low_risk");
    expect(getToolTier("linkedin_schedule_remove")).toBe("low_risk");
    expect(getToolTier("linkedin_react")).toBe("low_risk");
    expect(getToolTier("linkedin_comment")).toBe("low_risk");
  });

  it("classifies high-risk tools", () => {
    expect(getToolTier("linkedin_post")).toBe("high_risk");
    expect(getToolTier("linkedin_drafts_publish")).toBe("high_risk");
    expect(getToolTier("linkedin_delete")).toBe("high_risk");
  });
});

describe("Pending action lifecycle", () => {
  it("creates and retrieves a pending action", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "Post: Hello world",
      { text: "Hello world" }
    );
    expect(action.id).toBeTruthy();
    expect(action.toolName).toBe("linkedin_post");
    expect(action.tier).toBe("high_risk");
    expect(action.requiredKeyword).toBe("POST IT");

    const retrieved = getPendingAction(action.id);
    expect(retrieved).not.toBeNull();
    expect(retrieved!.id).toBe(action.id);
  });

  it("confirms with correct keyword and returns toolName + payload", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "Post: Test",
      { text: "Test" }
    );
    const result = confirmAction(action.id, "POST IT");
    expect(result.success).toBe(true);
    expect(result.toolName).toBe("linkedin_post");
    expect(result.payload).toEqual({ text: "Test" });
  });

  it("rejects wrong keyword but keeps action pending", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "Post: Test",
      { text: "Test" }
    );
    const result = confirmAction(action.id, "WRONG");
    expect(result.success).toBe(false);
    expect(result.error).toContain("POST IT");

    const stillThere = getPendingAction(action.id);
    expect(stillThere).not.toBeNull();
  });

  it("consumes action after successful confirmation", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "Post: Test",
      { text: "Test" }
    );
    confirmAction(action.id, "POST IT");

    const gone = getPendingAction(action.id);
    expect(gone).toBeNull();
  });

  it("rejects expired actions", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "Post: Test",
      { text: "Test" }
    );
    // Manually expire it
    const stored = getPendingAction(action.id);
    stored!.expiresAt = Date.now() - 1000;

    const result = confirmAction(action.id, "POST IT");
    expect(result.success).toBe(false);
    expect(result.error).toContain("expired");
  });

  it("rejects non-existent action ID", () => {
    const result = confirmAction("nonexistent-id", "POST IT");
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
  });
});

describe("OVERRIDE LINT bypass", () => {
  it("BYPASS_KEYWORD is exported as 'OVERRIDE LINT'", () => {
    expect(BYPASS_KEYWORD).toBe("OVERRIDE LINT");
  });

  it("action without bypass_lint confirms with just the main keyword", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "preview",
      { text: "hello" }
    );
    const result = confirmAction(action.id, "POST IT");
    expect(result.success).toBe(true);
  });

  it("action with bypass_lint=true rejects if bypass keyword missing", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "preview",
      { text: "hello", bypass_lint: true }
    );
    const result = confirmAction(action.id, "POST IT");
    expect(result.success).toBe(false);
    expect(result.error).toContain("OVERRIDE LINT");
  });

  it("action with bypass_lint=true rejects if bypass keyword wrong", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "preview",
      { text: "hello", bypass_lint: true }
    );
    const result = confirmAction(action.id, "POST IT", "NOPE");
    expect(result.success).toBe(false);
  });

  it("action with bypass_lint=true succeeds with both keywords", () => {
    const action = createPendingAction(
      "linkedin_post",
      "high_risk",
      "POST IT",
      "preview",
      { text: "hello", bypass_lint: true }
    );
    const result = confirmAction(action.id, "POST IT", "OVERRIDE LINT");
    expect(result.success).toBe(true);
    expect(result.payload?.bypass_lint).toBe(true);
  });
});

describe("v2.1 scrape-side tool tiers", () => {
  it("classifies scrape system tools", () => {
    expect(getToolTier("linkedin_scrape_login")).toBe("system");
  });
  it("classifies scrape read tools", () => {
    expect(getToolTier("linkedin_scrape_status")).toBe("read_only");
    expect(getToolTier("linkedin_inbox")).toBe("read_only");
    expect(getToolTier("linkedin_conversation_get")).toBe("read_only");
    expect(getToolTier("linkedin_conversation_search")).toBe("read_only");
    expect(getToolTier("linkedin_profile_get")).toBe("read_only");
    expect(getToolTier("linkedin_profile_sidebar")).toBe("read_only");
    expect(getToolTier("linkedin_people_search")).toBe("read_only");
    expect(getToolTier("linkedin_company_get")).toBe("read_only");
    expect(getToolTier("linkedin_company_posts")).toBe("read_only");
    expect(getToolTier("linkedin_post_engagement")).toBe("read_only");
  });
  it("classifies scrape write tools as high_risk", () => {
    expect(getToolTier("linkedin_message_send")).toBe("high_risk");
    expect(getToolTier("linkedin_connect_send")).toBe("high_risk");
  });
  it("uses SEND IT keyword for scrape writes", () => {
    expect(getRequiredKeyword("linkedin_message_send")).toBe("SEND IT");
    expect(getRequiredKeyword("linkedin_connect_send")).toBe("SEND IT");
  });
});
