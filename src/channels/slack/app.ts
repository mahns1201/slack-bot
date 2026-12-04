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
  // 처리 중인 대화 키. 한 프로세스 안에서만 유효하다
  const inFlight = new Set<string>();

  const parseReadIntent = soul.parseReadIntent ?? defaultParseReadIntent;
  const isThreadBasedQuery = soul.isThreadBasedQuery ?? defaultIsThreadBasedQuery;

  function errorText(error: unknown): string {
    return soul.formatError(describeError(error));
  }

  // soul 을 앞에 붙여 같은 스레드에 다른 soul 봇이 있어도 대화가 섞이지 않게 한다
  function makeSessionKey(teamId: string, channelId: string, rootThreadTs: string): string {
    return `${soul.name}:${teamId}:${channelId}:${rootThreadTs}`;
  }

  // 엔진이 대화를 직접 이어가는 경우 (gemini-cli). 봇은 상태를 들지 않고 대화 키만 넘긴다
  // 응답이 느려 진행 메시지를 먼저 올리고 결과로 고쳐 쓴다
  async function answerStateful(
    key: string,
    isNewConversation: boolean,
    channelId: string,
    rootThreadTs: string,
    userAsk: string,
    userId: string | undefined
  ): Promise<void> {
    const progressTs = await postInThread(botClient, channelId, rootThreadTs, soul.systemText.loading);
    const startedAt = Date.now();

    try {
      const reply = await engine.ask({
        systemPrompt: soul.buildSystemPrompt(),
        primerReplies: soul.primerReplies,
        userAsk,
        conversationKey: key,
        isNewConversation
      });

      console.log(
        JSON.stringify({
          event: "engine_turn",
          engine: engine.name,
          key,
          userId,
          sessionId: reply.sessionId,
          resumed: reply.resumed,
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

      // 같은 스레드에서 앞선 요청이 끝나기 전에 온 멘션은 처리하지 않는다. 세션·기록이 엇갈리는 것을 막는다
      if (inFlight.has(key)) {
        await replyInThread(botClient, channelId, rootThreadTs, soul.systemText.busy);
        return;
      }

      inFlight.add(key);
      try {
        if (engine.stateful) {
          const userId = "user" in event ? event.user : undefined;
          // 스레드 밖 멘션은 이 메시지가 새 스레드의 루트라 새 대화가 확실하다
          const isNewConversation = !event.thread_ts;
          await answerStateful(key, isNewConversation, channelId, rootThreadTs, userAsk, userId);
          return;
        }

        const session = sessionStore.get(key) ?? {history: []};

        const readIntent = parseReadIntent(userAsk);

        if (readIntent.shouldRead) {
          session.threadContext = await buildTranscript(
            botClient,
            userClient,
            channelId,
            rootThreadTs,
            readIntent.limit
          );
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
      } finally {
        inFlight.delete(key);
      }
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
