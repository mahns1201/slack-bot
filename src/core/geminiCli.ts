import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";

export type GeminiCliOptions = {
  cwd: string;
  timeoutMs: number;
};

export type GeminiCliResult = {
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

export async function askGeminiCli(
  prompt: string,
  sessionId: string | undefined,
  options: GeminiCliOptions
): Promise<GeminiCliResult> {
  const id = sessionId ?? randomUUID();
  const args = [
    `--prompt=${prompt}`,
    "--output-format=json",
    "--approval-mode=plan",
    "--skip-trust",
    sessionId ? `--resume=${id}` : `--session-id=${id}`
  ];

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
    sessionId: parsed.session_id ?? id,
    response: parsed.response?.trim() || "",
    toolCalls
  };
}

function runGemini(args: string[], options: GeminiCliOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "gemini",
      args,
      {cwd: options.cwd, timeout: options.timeoutMs, maxBuffer: MAX_BUFFER, env: process.env},
      (error, stdout, stderr) => {
        if (error) {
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
