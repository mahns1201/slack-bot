import {App, LogLevel} from "@slack/bolt";
import {WebClient} from "@slack/web-api";
import {GoogleGenAI} from "@google/genai";
import {PersonaConfig, Session} from "./types";
import {stripMention, replyInThread, replyErrorInThread} from "./slack";
import {buildTranscript, defaultParseReadIntent, defaultIsThreadBasedQuery} from "./transcript";
import {askGemini} from "./gemini";

type BotEnv = {
  slackBotToken: string;
  slackSigningSecret: string;
  slackUserToken?: string;
  geminiApiKey: string;
  geminiModel?: string;
  port?: number;
  allowedChannels?: Set<string>;
};

export function createBot(persona: PersonaConfig, env: BotEnv) {
  const {
    slackBotToken,
    slackSigningSecret,
    slackUserToken,
    geminiApiKey,
    geminiModel = "gemini-2.5-flash",
    port = 3000,
    allowedChannels = new Set<string>()
  } = env;

  const app = new App({
    token: slackBotToken,
    signingSecret: slackSigningSecret,
    logLevel: LogLevel.INFO
  });

  const botClient = new WebClient(slackBotToken);
  const userClient = slackUserToken ? new WebClient(slackUserToken) : null;
  const ai = new GoogleGenAI({apiKey: geminiApiKey});

  const sessionStore = new Map<string, Session>();

  const parseReadIntent = persona.parseReadIntent ?? defaultParseReadIntent;
  const isThreadBasedQuery = persona.isThreadBasedQuery ?? defaultIsThreadBasedQuery;

  function makeSessionKey(teamId: string, channelId: string, rootThreadTs: string): string {
    return `${teamId}:${channelId}:${rootThreadTs}`;
  }

  app.event("app_mention", async ({event, context, client, logger, body}) => {
    try {
      const channelId = event.channel;
      const teamId = body.team_id;
      const rootThreadTs = event.thread_ts ?? event.ts;
      const botUserId = context.botUserId;

      if (!teamId || !channelId || !rootThreadTs) return;

      if (allowedChannels.size > 0 && !allowedChannels.has(channelId)) {
        await client.chat.postMessage({
          channel: channelId,
          thread_ts: rootThreadTs,
          text: persona.systemText.channelNotAllowed
        });
        return;
      }

      if ("bot_id" in event && event.bot_id) return;

      const userAsk = stripMention(event.text ?? "", botUserId) || "말을 이어 아뢰라";
      const key = makeSessionKey(teamId, channelId, rootThreadTs);
      const session = sessionStore.get(key) ?? {history: []};

      const readIntent = parseReadIntent(userAsk);

      if (readIntent.shouldRead) {
        const transcript = await buildTranscript(
          botClient,
          userClient,
          channelId,
          rootThreadTs,
          readIntent.limit
        );

        session.threadContext = transcript;
        session.lastReadLimit = readIntent.limit ?? "all";

        const guidePrompt = readIntent.limit
          ? `최근 ${readIntent.limit}개의 메시지를 읽어 문맥을 파악했음을 전하께 자연스럽게 짧게 아뢰어라. 2문장 이내.`
          : "thread의 앞선 내용을 모두 읽어 문맥을 파악했음을 전하께 자연스럽게 짧게 아뢰어라. 2문장 이내.";

        const answer = await askGemini(ai, geminiModel, persona.buildSystemPrompt, {
          history: session.history.slice(-8),
          threadContext: session.threadContext,
          userAsk: guidePrompt
        });

        session.history.push({role: "user", text: userAsk});
        session.history.push({role: "model", text: answer});
        sessionStore.set(key, {...session, history: session.history.slice(-20)});

        await replyInThread(botClient, channelId, rootThreadTs, answer);
        return;
      }

      if (isThreadBasedQuery(userAsk) && !session.threadContext) {
        const answer = persona.systemText.noThreadContext;
        session.history.push({role: "user", text: userAsk});
        session.history.push({role: "model", text: answer});
        sessionStore.set(key, {...session, history: session.history.slice(-20)});

        await replyInThread(botClient, channelId, rootThreadTs, answer);
        return;
      }

      const answer = await askGemini(ai, geminiModel, persona.buildSystemPrompt, {
        history: session.history.slice(-6),
        threadContext: session.threadContext,
        userAsk
      });

      session.history.push({role: "user", text: userAsk});
      session.history.push({role: "model", text: answer});
      sessionStore.set(key, {...session, history: session.history.slice(-20)});

      await replyInThread(botClient, channelId, rootThreadTs, answer);
    } catch (error) {
      logger.error(error);

      const channelId = (event as {channel?: string}).channel;
      const threadTs =
        (event as {thread_ts?: string; ts?: string}).thread_ts ??
        (event as {thread_ts?: string; ts?: string}).ts;

      if (channelId && threadTs) {
        await replyErrorInThread(botClient, channelId, threadTs, error);
      }
    }
  });

  return {
    start: async () => {
      await app.start(port);
      console.log(`[${persona.buildSystemPrompt().slice(0, 20)}...] HTTP mode app started on port ${port}`);
    }
  };
}