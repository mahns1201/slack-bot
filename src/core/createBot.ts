import {App, LogLevel} from "@slack/bolt";
import {WebClient} from "@slack/web-api";
import {GoogleGenAI} from "@google/genai";
import {Engine, PersonaConfig, Session} from "./types";
import {
  stripMention,
  replyInThread,
  replyErrorInThread,
  postInThread,
  updateMessage,
  formatErrorText
} from "./slack";
import {buildTranscript, defaultParseReadIntent, defaultIsThreadBasedQuery} from "./transcript";
import {askGemini} from "./gemini";
import {askGeminiCli, GeminiCliOptions} from "./geminiCli";

type BotEnv = {
  slackBotToken: string;
  slackAppToken: string;
  slackUserToken?: string;
  geminiApiKey: string;
  geminiModel?: string;
  allowedChannels?: Set<string>;
  engine?: Engine;
  geminiCli?: GeminiCliOptions;
};

export function createBot(persona: PersonaConfig, env: BotEnv) {
  const {
    slackBotToken,
    slackAppToken,
    slackUserToken,
    geminiApiKey,
    geminiModel = "gemini-2.5-flash",
    allowedChannels = new Set<string>(),
    engine = "api",
    geminiCli
  } = env;

  if (engine === "cli" && !geminiCli) {
    throw new Error("geminiCli options are required when engine is cli.");
  }

  const app = new App({
    token: slackBotToken,
    appToken: slackAppToken,
    socketMode: true,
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

  async function answerWithCli(
    options: GeminiCliOptions,
    key: string,
    session: Session,
    channelId: string,
    rootThreadTs: string,
    userAsk: string,
    userId: string | undefined
  ): Promise<void> {
    const progressTs = await postInThread(botClient, channelId, rootThreadTs, persona.systemText.working);
    const prompt = session.cliSessionId
      ? userAsk
      : `${persona.buildSystemPrompt()}\n\n[질문]\n${userAsk}`;
    const startedAt = Date.now();

    try {
      const result = await askGeminiCli(prompt, session.cliSessionId, options);
      sessionStore.set(key, {...session, cliSessionId: result.sessionId});

      console.log(
        JSON.stringify({
          event: "gemini_cli_turn",
          key,
          userId,
          sessionId: result.sessionId,
          resumed: Boolean(session.cliSessionId),
          durationMs: Date.now() - startedAt,
          toolCalls: result.toolCalls
        })
      );

      const answer = result.response || "전하, 마땅한 답을 아뢰지 못하였사옵니다.";
      if (progressTs) {
        await updateMessage(botClient, channelId, progressTs, answer);
      } else {
        await replyInThread(botClient, channelId, rootThreadTs, answer);
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "gemini_cli_error",
          key,
          userId,
          durationMs: Date.now() - startedAt,
          message: error instanceof Error ? error.message : String(error)
        })
      );

      if (progressTs) {
        await updateMessage(botClient, channelId, progressTs, formatErrorText(error));
      } else {
        await replyErrorInThread(botClient, channelId, rootThreadTs, error);
      }
    }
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

      if (engine === "cli" && geminiCli) {
        const userId = "user" in event ? event.user : undefined;
        await answerWithCli(geminiCli, key, session, channelId, rootThreadTs, userAsk, userId);
        return;
      }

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
      await app.start();
      console.log(`[${persona.buildSystemPrompt().slice(0, 20)}...] Socket mode app started (engine: ${engine})`);
    }
  };
}