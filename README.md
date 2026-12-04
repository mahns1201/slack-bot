# Mahns Slack Bot

Node.js + TypeScript 기반의 페르소나 슬랙 AI 봇 프레임워크입니다. 현재 **조말생** (조선 병조판서) 페르소나가 구현되어 있으며, 새로운 봇 페르소나를 쉽게 추가할 수 있는 모듈러 구조입니다.

## 기능

- 슬랙 멘션(@봇) 기반 대화
- 스레드별 독립적인 대화 히스토리 유지
- 스레드 내 메시지 요약 / 분석 지원
- 채널 허용 목록(allowlist)으로 봇 응답 채널 제한
- Google Gemini AI 연동

## 디렉터리 구조

봇 하나는 세 축의 조합입니다. 어디서 도는지 (channel), 누구로 말하는지 (soul), 무엇으로 생각하는지 (engine).

```
slack-bot/
├── src/
│   ├── main.ts                 # 실행 진입점. --channel, --soul 인자로 조합 선택
│   ├── config.ts               # .env 로드·검증 (채널별·엔진별 설정)
│   ├── channels/               # 어디서 도나 (플랫폼 연결)
│   │   ├── index.ts            # 채널 등록 목록
│   │   └── slack/
│   │       ├── app.ts          # Bolt 앱 초기화, 멘션 처리, 세션 관리
│   │       ├── messages.ts     # 멘션 제거, 텍스트 정제, 유저 이름 캐싱, 스레드 응답
│   │       ├── transcript.ts   # 스레드 메시지 수집·포맷팅, 읽기 의도 파싱
│   │       └── types.ts        # Session, SlackReplyMessage
│   ├── souls/                  # 누구로 말하나 (페르소나)
│   │   ├── index.ts            # 페르소나 등록 목록
│   │   ├── types.ts            # Soul, ReadIntent
│   │   └── jomalssaeng.ts      # 조말생 프롬프트와 말투 문구 (시스템 메시지·오류·빈 답 등)
│   └── engines/                # 무엇으로 생각하나 (LLM)
│       ├── index.ts            # ENGINE 설정으로 엔진 생성
│       ├── types.ts            # Engine 인터페이스, ChatTurn
│       └── gemini/
│           ├── api.ts          # Gemini API (stateless, 대화 기록을 매 턴 전달)
│           └── cli.ts          # 로컬 Gemini CLI (stateful, 대화 키 → UUIDv5 세션 ID 로 대화 이어감)
├── dist/                       # TypeScript 컴파일 결과물
├── logs/                       # 실행 로그
├── .env                        # 환경 변수 (미포함)
├── .env.sample                 # 환경 변수 템플릿
├── package.json
└── tsconfig.json
```

## 아키텍처 개요

```
main.ts   ← --channel, --soul 인자 + ENGINE 설정
   ↓
createEngine()  →  startSlack(soul, engine)
   ↓
Slack 멘션 이벤트   ← 채널 허용 여부 확인
   ↓
engine.stateful ?
   ├─ 예 (gemini-cli)  : 진행 메시지 게시 → engine.ask(대화 키) → 진행 메시지를 답으로 수정
   └─ 아니오 (gemini-api): 읽기 의도 파악 → (조건부) 스레드 수집 → engine.ask(기록·문맥) → 스레드에 응답
```

### 세션 관리

- 대화 키: `soulName:teamId:channelId:threadTs` (스레드 하나 = 대화 하나)
- stateless 엔진 (gemini-api): 봇이 인메모리로 최대 20턴 저장, 엔진에는 최근 6~8턴만 전달. 재시작 시 초기화
- stateful 엔진 (gemini-cli): 봇은 상태를 들지 않음. 대화 키를 UUIDv5 로 바꾼 값을 Gemini 세션 ID 로 써서 `--resume` 을 먼저 시도하고, 세션이 없으면 `--session-id` 로 새로 만듦. 같은 스레드는 항상 같은 세션 ID 가 되므로 봇을 재시작해도 이어짐
  - 세션 파일 위치: `~/.gemini/tmp/<GEMINI_CLI_CWD 프로젝트>/chats/`. `GEMINI_CLI_CWD` 를 바꾸면 기존 스레드는 새 세션으로 시작
  - `cli.ts` 의 `SESSION_NAMESPACE` 를 바꾸면 모든 대화가 끊기므로 고정

## 환경 변수 설정

`.env.sample`을 복사하여 `.env` 파일을 생성합니다.

```bash
cp .env.sample .env
```

| 변수명                  | 필수        | 설명                                                                    |
| ----------------------- | ----------- | ----------------------------------------------------------------------- |
| `SLACK_BOT_TOKEN`       | ✅          | Slack 봇 토큰 (`xoxb-...`)                                              |
| `SLACK_APP_TOKEN`       | ✅          | Socket Mode 앱 토큰 (`xapp-...`, scope `connections:write`)             |
| `SLACK_USER_TOKEN`      | -           | 유저 토큰 (추가 API 접근 시)                                            |
| `GEMINI_API_KEY`        | `api` 시 ✅ | Google Gemini API 키 (`cli` 는 CLI 가 이 환경 변수를 그대로 물려받음)   |
| `GEMINI_MODEL`          | -           | Gemini 모델 (기본값: `gemini-2.5-flash`)                                |
| `ALLOWED_CHANNELS`      | -           | 허용할 채널 ID 목록 (쉼표 구분, 미설정 시 전체 허용)                    |
| `ENGINE`                | -           | 응답 엔진 `api` (Gemini API) 또는 `cli` (로컬 Gemini CLI). 기본값 `api` |
| `GEMINI_CLI_CWD`        | `cli` 시 ✅ | Gemini CLI 실행 디렉터리 절대 경로                                      |
| `GEMINI_CLI_TIMEOUT_MS` | -           | CLI 턴당 제한 시간 (기본값: `180000`)                                   |

## 실행

### 개발 환경

```bash
yarn dev:jomalssaeng
# 같은 동작
npx tsx src/main.ts --channel=slack --soul=jomalssaeng
```

### 프로덕션

```bash
yarn build
yarn start:jomalssaeng   # logs/jomalssaeng.log 에 기록
```

진입점은 `src/main.ts` 하나이고, `--channel` 로 플랫폼을, `--soul` 로 페르소나를 고릅니다. 엔진은 `.env` 의 `ENGINE` 으로 고릅니다. 인자가 빠지거나 등록되지 않은 이름이면 사용법을 출력하고 종료합니다.

## 확장하기

- 새 페르소나: `src/souls/이름.ts` 에 `Soul` 객체를 만들고 `src/souls/index.ts` 에 등록합니다. 필요하면 `package.json` 에 `dev:이름`, `start:이름` 스크립트를 추가합니다.
- 새 채널: `src/channels/이름/app.ts` 에 `(soul, engine) => Promise<void>` 시작 함수를 만들고 `src/channels/index.ts` 에 등록합니다. 설정은 `config.ts` 에 `load이름Config()` 로 추가합니다.
- 새 엔진: `src/engines/제공사/` 에 `Engine` 인터페이스 구현을 만들고 `config.ts` 의 `EngineConfig` 와 `src/engines/index.ts` 의 `createEngine` 에 추가합니다.

## 기술 스택

- **Runtime**: Node.js
- **Language**: TypeScript
- **Slack SDK**: [@slack/bolt](https://github.com/slackapi/bolt-js) v4
- **AI**: Google Gemini (`@google/genai`)
- **Dev**: tsx (TypeScript 실행기)
