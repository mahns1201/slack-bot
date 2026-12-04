import {WebClient} from "@slack/web-api";

const userNameCache = new Map<string, string>();

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripMention(text: string, botUserId?: string): string {
  if (!text) return "";
  if (botUserId) {
    return text.replace(new RegExp(`<@${escapeRegExp(botUserId)}>`, "g"), "").trim();
  }
  return text.replace(/<@[A-Z0-9]+>/g, "").trim();
}

export function cleanSlackText(text: string): string {
  return text
    .replace(/<@([A-Z0-9]+)>/g, "@$1")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<([^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<([^>]+)>/g, "$1")
    .trim();
}

export async function getUserName(botClient: WebClient, userId: string): Promise<string> {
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

export async function replyInThread(
  botClient: WebClient,
  channelId: string,
  threadTs: string,
  text: string
): Promise<void> {
  await botClient.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text
  });
}

const SLACK_TEXT_LIMIT = 39000;

export async function postInThread(
  botClient: WebClient,
  channelId: string,
  threadTs: string,
  text: string
): Promise<string | undefined> {
  const result = await botClient.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text
  });

  return result.ts;
}

export async function updateMessage(
  botClient: WebClient,
  channelId: string,
  ts: string,
  text: string
): Promise<void> {
  const safeText = text.length > SLACK_TEXT_LIMIT ? `${text.slice(0, SLACK_TEXT_LIMIT)}\n...(이하 생략)` : text;

  await botClient.chat.update({
    channel: channelId,
    ts,
    text: safeText
  });
}

export function formatErrorText(error: unknown): string {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const safeErrorMessage = errorMessage.replace(/```/g, "'''");

  return `전하 하명하신 임무를 수행 중\n\`\`\`\n${safeErrorMessage}\n\`\`\`\n문제를 해결하지 못하여 완료하지 못하였사옵니다. 죽여주시옵소서.`;
}

export async function replyErrorInThread(
  botClient: WebClient,
  channelId: string,
  threadTs: string,
  error: unknown
): Promise<void> {
  await botClient.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: formatErrorText(error)
  });
}