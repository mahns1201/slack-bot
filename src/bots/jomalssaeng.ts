import "dotenv/config";
import {createBot} from "../core/createBot";
import {jomalssaengPersona} from "../personas/jomalssaeng";

const {
  SLACK_BOT_TOKEN,
  SLACK_SIGNING_SECRET,
  SLACK_USER_TOKEN,
  GEMINI_API_KEY,
  GEMINI_MODEL,
  PORT,
  ALLOWED_CHANNELS
} = process.env;

if (!SLACK_BOT_TOKEN || !SLACK_SIGNING_SECRET || !GEMINI_API_KEY) {
  throw new Error("Missing required environment variables.");
}

const allowedChannels = new Set(
  (ALLOWED_CHANNELS ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
);

const bot = createBot(jomalssaengPersona, {
  slackBotToken: SLACK_BOT_TOKEN,
  slackSigningSecret: SLACK_SIGNING_SECRET,
  slackUserToken: SLACK_USER_TOKEN,
  geminiApiKey: GEMINI_API_KEY,
  geminiModel: GEMINI_MODEL,
  port: Number(PORT ?? 3000),
  allowedChannels
});

bot.start();