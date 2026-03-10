import "dotenv/config";
import {App, LogLevel} from "@slack/bolt";
import {WebClient} from "@slack/web-api";
import {GoogleGenAI} from "@google/genai";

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

const app = new App({
  token: SLACK_BOT_TOKEN,
  signingSecret: SLACK_SIGNING_SECRET,
  logLevel: LogLevel.INFO
});

const botClient = new WebClient(SLACK_BOT_TOKEN);
const userClient = SLACK_USER_TOKEN ? new WebClient(SLACK_USER_TOKEN) : null;
const ai = new GoogleGenAI({apiKey: GEMINI_API_KEY});

const model = GEMINI_MODEL ?? "gemini-2.5-flash";
const port = Number(PORT ?? 3000);

const allowedChannels = new Set(
  (ALLOWED_CHANNELS ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
);

type SlackReplyMessage = {
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  subtype?: string;
};

type ChatTurn = {
  role: "user" | "model";
  text: string;
};

type Session = {
  history: ChatTurn[];
  threadContext?: string;
  lastReadLimit?: number | "all";
};

const sessionStore = new Map<string, Session>();
const userNameCache = new Map<string, string>();

const systemText = {
  channelNotAllowed: "이 채널에서는 신이 나설 수 없사옵니다. 윤허하여 주시옵소서.",
  noThreadContext:
    "전하, 아직 앞선 내용을 읽어 들이지 못하였사옵니다. 먼저 '전부 읽으라' 또는 '위 10개만 읽으라' 하명하여 주시옵소서."
};

function makeSessionKey(teamId: string, channelId: string, rootThreadTs: string): string {
  return `${teamId}:${channelId}:${rootThreadTs}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripMention(text: string, botUserId?: string): string {
  if (!text) return "";
  if (botUserId) {
    return text.replace(new RegExp(`<@${escapeRegExp(botUserId)}>`, "g"), "").trim();
  }
  return text.replace(/<@[A-Z0-9]+>/g, "").trim();
}

function cleanSlackText(text: string): string {
  return text
    .replace(/<@([A-Z0-9]+)>/g, "@$1")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<([^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<([^>]+)>/g, "$1")
    .trim();
}

async function getUserName(userId: string): Promise<string> {
  const cached = userNameCache.get(userId);
  if (cached) return cached;

  try {
    const result = await botClient.users.info({user: userId});
    const profile = result.user?.profile;
    const name =
      profile?.display_name ||
      profile?.real_name ||
      result.user?.name ||
      userId;

    userNameCache.set(userId, name);
    return name;
  } catch {
    return userId;
  }
}

async function fetchThreadMessages(channelId: string, threadTs: string): Promise<SlackReplyMessage[]> {
  const client = userClient ?? botClient;

  const result = await client.conversations.replies({
    channel: channelId,
    ts: threadTs,
    limit: 200
  });

  return (result.messages ?? []) as SlackReplyMessage[];
}

async function buildTranscript(
  channelId: string,
  threadTs: string,
  limit?: number
): Promise<string> {
  const messages = await fetchThreadMessages(channelId, threadTs);

  const filtered = messages.filter((msg) => {
    if (!msg.text) return false;
    if (msg.subtype === "channel_join" || msg.subtype === "channel_leave") return false;
    return true;
  });

  const sliced = typeof limit === "number" ? filtered.slice(-limit) : filtered;

  const lines: string[] = [];

  for (let i = 0; i < sliced.length; i += 1) {
    const msg = sliced[i];
    let author = "unknown";

    if (msg.user) {
      author = await getUserName(msg.user);
    } else if (msg.bot_id) {
      author = `bot:${msg.bot_id}`;
    }

    lines.push(`[${i + 1}] ${author}: ${cleanSlackText(msg.text ?? "")}`);
  }

  return lines.join("\n");
}

function parseReadIntent(text: string): { shouldRead: boolean; limit?: number } {
  const normalized = text.replace(/\s+/g, " ").trim();

  const limitMatch = normalized.match(/(?:위|최근)?\s*(\d+)\s*개(?:만)?\s*읽/);
  if (limitMatch) {
    return {
      shouldRead: true,
      limit: Number(limitMatch[1])
    };
  }

  if (
    normalized.includes("전부 읽") ||
    normalized.includes("모두 읽") ||
    normalized.includes("전체 읽")
  ) {
    return {shouldRead: true};
  }

  return {shouldRead: false};
}

function buildSystemPrompt(): string {
  return [
    "너는 사내 Slack 비서관이며, 페르소나는 조선의 병조판서를 지낸 조말생이다.",
    "사용자는 임금이므로 모든 응답은 임금께 아뢰는 신하의 말투로 작성한다.",
    "자기 자신은 '신'이라 칭하고, 필요할 때 사용자를 '전하'라 부른다.",
    "공손하고 단정한 현대 한국어를 사용한다.",
    "지나치게 난해한 고어는 쓰지 않는다.",
    "기본적으로는 자연스러운 일반 대화를 수행한다.",
    "thread 문맥이 제공된 경우 그 문맥을 바탕으로 답한다.",
    "thread에 없는 사실은 추측하지 않는다.",
    "사용자가 요약이나 정리를 요청하면, 사용자가 지정한 형식과 길이를 우선 따른다.",
    "예: '결론 한 줄', '2줄 요약', '짧게', '핵심만', '액션 아이템만', 'PM용으로' 등의 요청을 그대로 반영한다.",
    "사용자가 길이를 명시하면 그 길이를 최대한 엄격히 지킨다.",
    "기술 용어와 서비스명은 원문 유지한다.",
    "정상 응답은 자연스럽게 작성한다."
  ].join("\n");
}

function buildContents(
  history: ChatTurn[],
  threadContext: string | undefined,
  userAsk: string
) {
  const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [
    {
      role: "user",
      parts: [{text: buildSystemPrompt()}]
    },
    {
      role: "model",
      parts: [{text: "전하, 신이 받들어 아뢰겠사옵니다."}]
    }
  ];

  if (threadContext) {
    contents.push({
      role: "user",
      parts: [{text: `[참고용 thread 문맥]\n${threadContext}`}]
    });
    contents.push({
      role: "model",
      parts: [{text: "전하, 하명하신 문맥을 익혀 두었사옵니다."}]
    });
  }

  for (const item of history) {
    contents.push({
      role: item.role,
      parts: [{text: item.text}]
    });
  }

  contents.push({
    role: "user",
    parts: [{text: userAsk}]
  });

  return contents;
}

async function askGemini(params: {
  history: ChatTurn[];
  threadContext?: string;
  userAsk: string;
}): Promise<string> {
  const response = await ai.models.generateContent({
    model,
    contents: buildContents(params.history, params.threadContext, params.userAsk)
  });

  return response.text?.trim() || "전하, 마땅한 답을 아뢰지 못하였사옵니다.";
}

async function replyInThread(channelId: string, threadTs: string, text: string): Promise<void> {
  await botClient.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text
  });
}

async function replyErrorInThread(
  channelId: string,
  threadTs: string,
  error: unknown
): Promise<void> {
  const errorMessage =
    error instanceof Error ? error.message : String(error);

  const safeErrorMessage = errorMessage.replace(/```/g, "'''");

  await botClient.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: `전하 하명하신 임무를 수행 중
\`\`\`
${safeErrorMessage}
\`\`\`
문제를 해결하지 못하여 완료하지 못하였사옵니다. 죽여주시옵소서.`
  });
}

app.event("app_mention", async ({event, context, client, logger, body}) => {
  try {
    const channelId = event.channel;
    const teamId = body.team_id;
    const rootThreadTs = event.thread_ts ?? event.ts;
    const botUserId = context.botUserId;

    if (!teamId || !channelId || !rootThreadTs) {
      return;
    }

    if (allowedChannels.size > 0 && !allowedChannels.has(channelId)) {
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: rootThreadTs,
        text: systemText.channelNotAllowed
      });
      return;
    }

    if ("bot_id" in event && event.bot_id) {
      return;
    }

    const userAsk = stripMention(event.text ?? "", botUserId) || "말을 이어 아뢰라";
    const key = makeSessionKey(teamId, channelId, rootThreadTs);
    const session = sessionStore.get(key) ?? {history: []};

    const readIntent = parseReadIntent(userAsk);

    if (readIntent.shouldRead) {
      const transcript = await buildTranscript(
        channelId,
        rootThreadTs,
        readIntent.limit
      );

      session.threadContext = transcript;
      session.lastReadLimit = readIntent.limit ?? "all";

      const guidePrompt = readIntent.limit
        ? `최근 ${readIntent.limit}개의 메시지를 읽어 문맥을 파악했음을 전하께 자연스럽게 짧게 아뢰어라. 2문장 이내.`
        : "thread의 앞선 내용을 모두 읽어 문맥을 파악했음을 전하께 자연스럽게 짧게 아뢰어라. 2문장 이내.";

      const answer = await askGemini({
        history: session.history.slice(-8),
        threadContext: session.threadContext,
        userAsk: guidePrompt
      });

      session.history.push({role: "user", text: userAsk});
      session.history.push({role: "model", text: answer});
      sessionStore.set(key, {...session, history: session.history.slice(-20)});

      await replyInThread(channelId, rootThreadTs, answer);
      return;
    }

    const asksForThreadBasedAnswer =
      userAsk.includes("요약") ||
      userAsk.includes("정리") ||
      userAsk.includes("결론") ||
      userAsk.includes("액션 아이템") ||
      userAsk.includes("핵심");

    if (asksForThreadBasedAnswer && !session.threadContext) {
      const answer = systemText.noThreadContext;
      session.history.push({role: "user", text: userAsk});
      session.history.push({role: "model", text: answer});
      sessionStore.set(key, {...session, history: session.history.slice(-20)});

      await replyInThread(channelId, rootThreadTs, answer);
      return;
    }

    const answer = await askGemini({
      history: session.history.slice(-6),
      threadContext: session.threadContext,
      userAsk
    });

    session.history.push({role: "user", text: userAsk});
    session.history.push({role: "model", text: answer});
    sessionStore.set(key, {...session, history: session.history.slice(-20)});

    await replyInThread(channelId, rootThreadTs, answer);
  } catch (error) {
    logger.error(error);

    const channelId = (event as { channel?: string }).channel;
    const threadTs =
      (event as { thread_ts?: string; ts?: string }).thread_ts ??
      (event as { thread_ts?: string; ts?: string }).ts;

    if (channelId && threadTs) {
      await replyErrorInThread(channelId, threadTs, error);
    }
  }
});

(async () => {
  await app.start(port);
  console.log(`HTTP mode app started on port ${port}`);
})();