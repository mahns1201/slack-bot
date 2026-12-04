import {execFile} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {Engine, EngineReply, EngineRequest} from "../types";

export type GeminiCliConfig = {
  cwd: string;
  timeoutMs: number;
};

type GeminiCliResult = {
  sessionId: string;
  response: string;
  toolCalls: Record<string, number>;
};

type GeminiCliJson = {
  session_id?: string;
  response?: string;
  error?: {message?: string};
  stats?: {tools?: {byName?: Record<string, {count?: number}>}};
};

const MAX_BUFFER = 10 * 1024 * 1024;

// 대화 키를 세션 UUID 로 바꿀 때 쓰는 네임스페이스. 바꾸면 기존 대화가 모두 끊기므로 고정한다
const SESSION_NAMESPACE = "b0913bf4-b3e7-497d-b01d-2a937aa3e749";

// 세션 id 가 기대와 어긋나면 gemini 가 exit 42 와 아래 문구로 끝난다 (0.71.1 기준). 모델은 호출하지 않는다
// --resume 에 없는 id: "Invalid session identifier", --session-id 에 이미 있는 id: "already exists"
const SESSION_STATE_EXIT_CODE = 42;
const SESSION_STATE_MESSAGES = ["Invalid session identifier", "already exists"];

class SessionStateError extends Error {}

export function createGeminiCliEngine(config: GeminiCliConfig): Engine {
  return {
    name: "gemini-cli",
    stateful: true,
    async ask(request) {
      // 같은 대화 키는 항상 같은 세션 id 가 되므로 봇이 재시작해도 디스크의 세션을 이어 쓴다
      const sessionId = request.conversationKey ? uuidv5(request.conversationKey, SESSION_NAMESPACE) : randomUUID();

      const resume = async (): Promise<EngineReply> =>
        toReply(await askGeminiCli(request.userAsk, "resume", sessionId, config), true);
      // 새 세션의 첫 턴에만 시스템 프롬프트를 붙인다. 이후 턴은 CLI 세션이 문맥을 이어간다
      const create = async (): Promise<EngineReply> =>
        toReply(await askGeminiCli(buildFirstPrompt(request), "create", sessionId, config), false);

      if (!request.conversationKey) return create();

      // 새 대화가 확실하면 생성부터, 아니면 이어쓰기부터 시도하고 세션 상태가 어긋나면 반대쪽으로 한 번 넘어간다
      // 생성 쪽 폴백은 같은 이벤트 재전송이나 같은 스레드 첫 멘션 동시 도착으로 세션이 이미 있는 경우다
      const [first, fallback] = request.isNewConversation ? [create, resume] : [resume, create];
      try {
        return await first();
      } catch (error) {
        if (!(error instanceof SessionStateError)) throw error;
        return fallback();
      }
    }
  };
}

function toReply(result: GeminiCliResult, resumed: boolean): EngineReply {
  return {text: result.response, sessionId: result.sessionId, resumed, toolCalls: result.toolCalls};
}

function buildFirstPrompt(request: EngineRequest): string {
  return `${request.systemPrompt}\n\n[질문]\n${request.userAsk}`;
}

// RFC 4122 UUIDv5. namespace 와 name 의 SHA-1 해시라 같은 입력이면 항상 같은 값이 나온다
export function uuidv5(name: string, namespace: string): string {
  const hash = createHash("sha1")
    .update(Buffer.from(namespace.replace(/-/g, ""), "hex"))
    .update(name, "utf8")
    .digest();

  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;

  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function askGeminiCli(
  prompt: string,
  mode: "resume" | "create",
  sessionId: string,
  options: GeminiCliConfig
): Promise<GeminiCliResult> {
  const sessionArg = mode === "resume" ? `--resume=${sessionId}` : `--session-id=${sessionId}`;
  const args = [`--prompt=${prompt}`, "--output-format=json", "--approval-mode=plan", "--skip-trust", sessionArg];

  const stdout = await runGemini(args, options);
  const parsed = parseOutput(stdout);

  if (parsed.error?.message) {
    throw new Error(`Gemini CLI 오류: ${parsed.error.message}`);
  }

  const toolCalls: Record<string, number> = {};
  for (const [name, stat] of Object.entries(parsed.stats?.tools?.byName ?? {})) {
    toolCalls[name] = stat.count ?? 0;
  }

  return {
    sessionId: parsed.session_id ?? sessionId,
    response: parsed.response?.trim() || "",
    toolCalls
  };
}

function runGemini(args: string[], options: GeminiCliConfig): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "gemini",
      args,
      {cwd: options.cwd, timeout: options.timeoutMs, maxBuffer: MAX_BUFFER, env: process.env},
      (error, stdout, stderr) => {
        if (error) {
          if (error.code === SESSION_STATE_EXIT_CODE && SESSION_STATE_MESSAGES.some((m) => stderr.includes(m))) {
            reject(new SessionStateError(tail(stderr)));
            return;
          }
          const reason = error.killed ? `제한 시간 ${options.timeoutMs}ms 초과` : error.message;
          reject(new Error(`Gemini CLI 실행 실패: ${reason}\n${tail(stderr)}`));
          return;
        }
        resolve(stdout);
      }
    );

    // -p 는 stdin 입력을 이어 붙이므로 stdin 을 닫아야 대기하지 않는다
    child.stdin?.end();
  });
}

function parseOutput(stdout: string): GeminiCliJson {
  // JSON 앞에 경고 줄이 섞여 나올 수 있어 줄 첫머리의 '{' 부터 파싱한다
  const start = stdout.search(/^\{/m);
  if (start < 0) {
    throw new Error(`Gemini CLI 출력에서 JSON 을 찾지 못함\n${tail(stdout)}`);
  }

  try {
    return JSON.parse(stdout.slice(start)) as GeminiCliJson;
  } catch {
    throw new Error(`Gemini CLI 출력 JSON 파싱 실패\n${tail(stdout)}`);
  }
}

function tail(text: string, length = 500): string {
  return text.length > length ? `...${text.slice(-length)}` : text;
}
