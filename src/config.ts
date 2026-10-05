import * as fs from "node:fs";
import * as path from "node:path";
import type { Config } from "./types/index.js";

const CONFIG_DIR = path.join(process.env.HOME || "~", ".linkedin-mcp");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

const DEFAULT_CONFIG: Config = {
  scopes: ["openid", "profile", "w_member_social"],
  api_tier: "consumer",
};

export function loadConfig(): Config {
  try {
    if (!fs.existsSync(CONFIG_DIR)) {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }

    if (!fs.existsSync(CONFIG_FILE)) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), {
        mode: 0o600,
      });
      return DEFAULT_CONFIG;
    }

    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"));
    return {
      scopes: Array.isArray(raw.scopes) ? raw.scopes : DEFAULT_CONFIG.scopes,
      api_tier:
        raw.api_tier === "community_management"
          ? "community_management"
          : "consumer",
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

let _config: Config | null = null;

export function getConfig(): Config {
  if (!_config) {
    _config = loadConfig();
  }
  return _config;
}

export function isConsumerTier(): boolean {
  return getConfig().api_tier === "consumer";
}
