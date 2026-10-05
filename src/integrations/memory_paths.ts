import * as path from "node:path";
import * as os from "node:os";

// Optional strategy files (post log, running theses, narrative arcs). If they
// are absent the integrations skip quietly, so posting works without them.
// Default: the Claude Code memory folder for a session started in the home
// directory, e.g. /Users/jane -> ~/.claude/projects/-Users-jane/memory/linkedin.
// Override with LINKEDIN_MCP_MEMORY_DIR.
export function resolveMemoryDir(
  home: string = os.homedir(),
  override: string | undefined = process.env.LINKEDIN_MCP_MEMORY_DIR,
): string {
  if (override && override.trim().length > 0) return override;
  const projectSlug = home.replace(/[^a-zA-Z0-9]/g, "-");
  return path.join(home, ".claude", "projects", projectSlug, "memory", "linkedin");
}

const BASE = resolveMemoryDir();

export const POST_LOG_PATH = path.join(BASE, "post_log.md");
export const THESES_PATH = path.join(BASE, "running_theses.md");
export const ARCS_PATH = path.join(BASE, "narrative_arcs.md");
