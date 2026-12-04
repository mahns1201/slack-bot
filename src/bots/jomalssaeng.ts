import "dotenv/config";
import {createBot} from "../core/createBot";
import {jomalssaengPersona} from "../personas/jomalssaeng";

const {
  SLACK_BOT_TOKEN,
  SLACK_APP_TOKEN,
  SLACK_USER_TOKEN,
  GEMINI_API_KEY,
  GEMINI_MODEL,
  ALLOWED_CHANNELS
} = process.env;

if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN || !GEMINI_API_KEY) {
  throw new Error(
    "Missing required environment variables. SLACK_BOT_TOKEN, SLACK_APP_TOKEN, and GEMINI_API_KEY are required."
  );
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
  allowedChannels
});

bot.start();