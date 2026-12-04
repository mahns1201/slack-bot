import {WebClient} from "@slack/web-api";
import {ReadIntent} from "../../souls/types";
import {SlackReplyMessage} from "./types";
import {cleanSlackText, getUserName} from "./messages";

export async function fetchThreadMessages(
  botClient: WebClient,
  userClient: WebClient | null,
  channelId: string,
  threadTs: string
): Promise<SlackReplyMessage[]> {
  const client = userClient ?? botClient;

  const result = await client.conversations.replies({
    channel: channelId,
    ts: threadTs,
    limit: 200
  });

  return (result.messages ?? []) as SlackReplyMessage[];
}

export async function buildTranscript(
  botClient: WebClient,
  userClient: WebClient | null,
  channelId: string,
  threadTs: string,
  limit?: number
): Promise<string> {
  const messages = await fetchThreadMessages(botClient, userClient, channelId, threadTs);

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
      author = await getUserName(botClient, msg.user);
    } else if (msg.bot_id) {
      author = `bot:${msg.bot_id}`;
    }

    lines.push(`[${i + 1}] ${author}: ${cleanSlackText(msg.text ?? "")}`);
  }

  return lines.join("\n");
}

export function defaultParseReadIntent(text: string): ReadIntent {
  const normalized = text.replace(/\s+/g, " ").trim();

  const limitMatch = normalized.match(/(?:위|최근)?\s*(\d+)\s*개(?:만)?\s*읽/);
  if (limitMatch) {
    return {shouldRead: true, limit: Number(limitMatch[1])};
  }

  if (normalized.includes("전부 읽") || normalized.includes("모두 읽") || normalized.includes("전체 읽")) {
    return {shouldRead: true};
  }

  return {shouldRead: false};
}

export function defaultIsThreadBasedQuery(text: string): boolean {
  return (
    text.includes("요약") ||
    text.includes("정리") ||
    text.includes("결론") ||
    text.includes("액션 아이템") ||
    text.includes("핵심")
  );
}
