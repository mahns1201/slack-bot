import "dotenv/config";
import {existsSync, statSync} from "node:fs";

export type SlackConfig = {
  botToken: string;
  appToken: string;
  userToken?: string;
  allowedChannels: Set<string>;
};

export type EngineConfig = {kind: "api"; apiKey: string; model: string} | {kind: "cli"; cwd: string; timeoutMs: number};

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_CLI_TIMEOUT_MS = 180000;

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string): string | undefined {
  return process.env[name] || undefined;
}

export function loadSlackConfig(): SlackConfig {
  return {
    botToken: required("SLACK_BOT_TOKEN"),
    appToken: required("SLACK_APP_TOKEN"),
    userToken: optional("SLACK_USER_TOKEN"),
    allowedChannels: new Set(
      (optional("ALLOWED_CHANNELS") ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    )
  };
}

export function loadEngineConfig(): EngineConfig {
  const kind = optional("ENGINE") ?? "api";

  if (kind === "api") {
    return {
      kind,
      apiKey: required("GEMINI_API_KEY"),
      model: optional("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL
    };
  }

  if (kind === "cli") {
    const cwd = required("GEMINI_CLI_CWD");
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new Error(`GEMINI_CLI_CWD must be an existing directory: ${cwd}`);
    }
    return {
      kind,
      cwd,
      timeoutMs: Number(optional("GEMINI_CLI_TIMEOUT_MS") ?? DEFAULT_CLI_TIMEOUT_MS)
    };
  }

  throw new Error(`ENGINE must be "api" or "cli": ${kind}`);
}
