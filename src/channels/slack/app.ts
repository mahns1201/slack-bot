import {App, LogLevel} from "@slack/bolt";
import {WebClient} from "@slack/web-api";
import {loadSlackConfig} from "../../config";
import {Engine} from "../../engines/types";
import {Soul} from "../../souls/types";
import {describeError, postInThread, replyInThread, stripMention, updateMessage} from "./messages";
import {buildTranscript, defaultIsThreadBasedQuery, defaultParseReadIntent} from "./transcript";
import {Session} from "./types";

export async function startSlack(soul: Soul, engine: Engine): Promise<void> {
  const config = loadSlackConfig();

  const app = new App({
    token: config.botToken,
    appToken: config.appToken,
    socketMode: true,
    logLevel: LogLevel.INFO
  });

  const botClient = new WebClient(config.botToken);
  const userClient = config.userToken ? new WebClient(config.userToken) : null;

  const sessionStore = new Map<string, Session>();

  const parseReadIntent = soul.parseReadIntent ?? defaultParseReadIntent;
  const isThreadBasedQuery = soul.isThreadBasedQuery ?? defaultIsThreadBasedQuery;

  function errorText(error: unknown): string {
    return soul.formatError(describeError(error));
  }

  function makeSessionKey(teamId: string, channelId: string, rootThreadTs: string): string {
    return `${teamId}:${channelId}:${rootThreadTs}`;
  }

  // 엔진이 세션을 직접 이어가는 경우 (gemini-cli). 응답이 느려 진행 메시지를 먼저 올리고 결과로 고쳐 쓴다
  async function answerStateful(
    key: string,
    session: Session,
    channelId: string,
    rootThreadTs: string,
    userAsk: string,
    userId: string | undefined
  ): Promise<void> {
    const progressTs = await postInThread(botClient, channelId, rootThreadTs, soul.systemText.working);
    const startedAt = Date.now();

    try {
      const reply = await engine.ask({
        systemPrompt: soul.buildSystemPrompt(),
        primerReplies: soul.primerReplies,
        userAsk,
        sessionId: session.engineSessionId
      });
      sessionStore.set(key, {...session, engineSessionId: reply.sessionId});

      console.log(
        JSON.stringify({
          event: "engine_turn",
          engine: engine.name,
          key,
          userId,
          sessionId: reply.sessionId,
          resumed: Boolean(session.engineSessionId),
          durationMs: Date.now() - startedAt,
          toolCalls: reply.toolCalls
        })
      );

      const answer = reply.text || soul.systemText.emptyAnswer;
      if (progressTs) {
        await updateMessage(botClient, channelId, progressTs, answer);
      } else {
        await replyInThread(botClient, channelId, rootThreadTs, answer);
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "engine_error",
          engine: engine.name,
          key,
          userId,
          durationMs: Date.now() - startedAt,
          message: error instanceof Error ? error.message : String(error)
        })
      );

      if (progressTs) {
        await updateMessage(botClient, channelId, progressTs, errorText(error));
      } else {
        await replyInThread(botClient, channelId, rootThreadTs, errorText(error));
      }
    }
  }

  // 대화 기록을 봇이 들고 매 턴 넘기는 경우 (gemini-api)
  async function askStateless(session: Session, userAsk: string, historySize: number): Promise<string> {
    const reply = await engine.ask({
      systemPrompt: soul.buildSystemPrompt(),
      primerReplies: soul.primerReplies,
      history: session.history.slice(-historySize),
      threadContext: session.threadContext,
      userAsk
    });
    return reply.text || soul.systemText.emptyAnswer;
  }

  function remember(key: string, session: Session, userAsk: string, answer: string): void {
    session.history.push({role: "user", text: userAsk});
    session.history.push({role: "model", text: answer});
    sessionStore.set(key, {...session, history: session.history.slice(-20)});
  }

  app.event("app_mention", async ({event, context, client, logger, body}) => {
    try {
      const channelId = event.channel;
      const teamId = body.team_id;
      const rootThreadTs = event.thread_ts ?? event.ts;
      const botUserId = context.botUserId;

      if (!teamId || !channelId || !rootThreadTs) return;

      if (config.allowedChannels.size > 0 && !config.allowedChannels.has(channelId)) {
        await client.chat.postMessage({
          channel: channelId,
          thread_ts: rootThreadTs,
          text: soul.systemText.channelNotAllowed
        });
        return;
      }

      if ("bot_id" in event && event.bot_id) return;

      const userAsk = stripMention(event.text ?? "", botUserId) || soul.systemText.emptyMention;
      const key = makeSessionKey(teamId, channelId, rootThreadTs);
      const session = sessionStore.get(key) ?? {history: []};

      if (engine.stateful) {
        const userId = "user" in event ? event.user : undefined;
        await answerStateful(key, session, channelId, rootThreadTs, userAsk, userId);
        return;
      }

      const readIntent = parseReadIntent(userAsk);

      if (readIntent.shouldRead) {
        session.threadContext = await buildTranscript(botClient, userClient, channelId, rootThreadTs, readIntent.limit);
        session.lastReadLimit = readIntent.limit ?? "all";

        const answer = await askStateless(session, soul.buildThreadReadPrompt(readIntent.limit), 8);
        remember(key, session, userAsk, answer);
        await replyInThread(botClient, channelId, rootThreadTs, answer);
        return;
      }

      if (isThreadBasedQuery(userAsk) && !session.threadContext) {
        const answer = soul.systemText.noThreadContext;
        remember(key, session, userAsk, answer);
        await replyInThread(botClient, channelId, rootThreadTs, answer);
        return;
      }

      const answer = await askStateless(session, userAsk, 6);
      remember(key, session, userAsk, answer);
      await replyInThread(botClient, channelId, rootThreadTs, answer);
    } catch (error) {
      logger.error(error);

      const channelId = (event as {channel?: string}).channel;
      const threadTs =
        (event as {thread_ts?: string; ts?: string}).thread_ts ?? (event as {thread_ts?: string; ts?: string}).ts;

      if (channelId && threadTs) {
        await replyInThread(botClient, channelId, threadTs, errorText(error));
      }
    }
  });

  await app.start();
  console.log(`Slack socket mode app started (soul: ${soul.name}, engine: ${engine.name})`);
}
