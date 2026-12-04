import "dotenv/config";
import {existsSync, statSync} from "node:fs";
import {createBot} from "../core/createBot";
import {Engine} from "../core/types";
import {jomalssaengPersona} from "../personas/jomalssaeng";

const {
  SLACK_BOT_TOKEN,
  SLACK_APP_TOKEN,
  SLACK_USER_TOKEN,
  GEMINI_API_KEY,
  GEMINI_MODEL,
  ALLOWED_CHANNELS,
  ENGINE,
  GEMINI_CLI_CWD,
  GEMINI_CLI_TIMEOUT_MS
} = process.env;

if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN || !GEMINI_API_KEY) {
  throw new Error(
    "Missing required environment variables. SLACK_BOT_TOKEN, SLACK_APP_TOKEN, and GEMINI_API_KEY are required."
  );
}

const engine: Engine = (ENGINE || "api") as Engine;
if (engine !== "api" && engine !== "cli") {
  throw new Error(`ENGINE must be "api" or "cli": ${ENGINE}`);
}

if (engine === "cli" && (!GEMINI_CLI_CWD || !existsSync(GEMINI_CLI_CWD) || !statSync(GEMINI_CLI_CWD).isDirectory())) {
  throw new Error(`GEMINI_CLI_CWD must be an existing directory when ENGINE=cli: ${GEMINI_CLI_CWD}`);
}

const allowedChannels = new Set(
  (ALLOWED_CHANNELS ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
);

const bot = createBot(jomalssaengPersona, {
  slackBotToken: SLACK_BOT_TOKEN,
  slackAppToken: SLACK_APP_TOKEN,
  slackUserToken: SLACK_USER_TOKEN || undefined,
  geminiApiKey: GEMINI_API_KEY,
  geminiModel: GEMINI_MODEL || undefined,
  allowedChannels,
  engine,
  geminiCli:
    engine === "cli" && GEMINI_CLI_CWD
      ? {cwd: GEMINI_CLI_CWD, timeoutMs: Number(GEMINI_CLI_TIMEOUT_MS || 180000)}
      : undefined
});

bot.start();
