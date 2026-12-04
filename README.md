# Mahns Slack Bot

Node.js + TypeScript 기반의 페르소나 슬랙 AI 봇 프레임워크입니다. 현재 **조말생** (조선 병조판서) 페르소나가 구현되어 있으며, 새로운 봇 페르소나를 쉽게 추가할 수 있는 모듈러 구조입니다.

## 기능

- 슬랙 멘션(@봇) 기반 대화
- 스레드별 독립적인 대화 히스토리 유지
- 스레드 내 메시지 요약 / 분석 지원
- 채널 허용 목록(allowlist)으로 봇 응답 채널 제한
- Google Gemini AI 연동

## 디렉터리 구조

```
slack-bot/
├── src/
│   ├── bots/                   # 봇 진입점 (페르소나 별로 파일 추가)
│   │   └── jomalssaeng.ts      # 조말생 봇 실행 진입점
│   ├── core/                   # 공통 핵심 모듈
│   │   ├── types.ts            # TypeScript 타입 정의
│   │   ├── createBot.ts        # 봇 팩토리 & Slack 이벤트 핸들러
│   │   ├── slack.ts            # Slack 유틸리티 함수
│   │   ├── gemini.ts           # Google Gemini AI 연동
│   │   └── transcript.ts       # 스레드 메시지 트랜스크립트 빌더
│   └── personas/               # 봇 페르소나 설정
│       └── jomalssaeng.ts      # 조말생 페르소나 프롬프트 & 설정
├── dist/                       # TypeScript 컴파일 결과물
├── logs/                       # 실행 로그
├── .env                        # 환경 변수 (미포함)
├── .env.sample                 # 환경 변수 템플릿
├── package.json
└── tsconfig.json
```

## 아키텍처 개요

```
Slack 멘션 이벤트
       ↓
  createBot()          ← 채널 허용 여부 확인
       ↓
  의도 파악            ← "읽기" 요청 / 요약/정리 키워드 감지
       ↓
  트랜스크립트 수집     ← (조건부) fetchThreadMessages()
       ↓
  Gemini 프롬프트 구성  ← 페르소나 + 대화 히스토리 + 스레드 컨텍스트
       ↓
  askGemini()
       ↓
  스레드에 응답 포스팅
```

### 핵심 모듈 설명

| 파일                      | 역할                                                      |
| ------------------------- | --------------------------------------------------------- |
| `core/types.ts`           | `Session`, `ChatTurn`, `PersonaConfig` 등 공통 타입 정의  |
| `core/createBot.ts`       | Slack Bolt 앱 초기화, 이벤트 핸들러, 세션 관리 (인메모리) |
| `core/slack.ts`           | 멘션 제거, 슬랙 텍스트 정제, 유저 이름 캐싱, 스레드 응답  |
| `core/gemini.ts`          | Gemini API 호출, 멀티턴 대화 포맷 구성                    |
| `core/transcript.ts`      | 스레드 메시지 수집·포맷팅, 읽기 의도 파싱                 |
| `personas/jomalssaeng.ts` | 조말생 시스템 프롬프트 및 시스템 메시지 정의              |
| `bots/jomalssaeng.ts`     | 환경 변수 로드, 봇 인스턴스 생성 및 서버 시작             |

### 세션 관리

- 키: `teamId:channelId:threadTs`
- 스레드별로 독립적인 대화 히스토리 유지
- 최대 20턴 저장, Gemini에는 최근 6~8턴만 전달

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
| `GEMINI_API_KEY`        | ✅          | Google Gemini API 키                                                    |
| `GEMINI_MODEL`          | -           | Gemini 모델 (기본값: `gemini-2.5-flash`)                                |
| `ALLOWED_CHANNELS`      | -           | 허용할 채널 ID 목록 (쉼표 구분, 미설정 시 전체 허용)                    |
| `ENGINE`                | -           | 응답 엔진 `api` (Gemini API) 또는 `cli` (로컬 Gemini CLI). 기본값 `api` |
| `GEMINI_CLI_CWD`        | `cli` 시 ✅ | Gemini CLI 실행 디렉터리 절대 경로                                      |
| `GEMINI_CLI_TIMEOUT_MS` | -           | CLI 턴당 제한 시간 (기본값: `180000`)                                   |

## 실행

### 개발 환경

```bash
yarn dev:jomalssaeng
```

### 프로덕션

```bash
yarn build
yarn start:jomalssaeng
```

## 새 봇 페르소나 추가하기

1. `src/personas/새봇이름.ts` 생성 — `PersonaConfig` 타입에 맞게 프롬프트 작성
2. `src/bots/새봇이름.ts` 생성 — 환경 변수 로드 후 `createBot()` 호출
3. `package.json`에 `dev:새봇이름`, `start:새봇이름` 스크립트 추가

## 기술 스택

- **Runtime**: Node.js
- **Language**: TypeScript
- **Slack SDK**: [@slack/bolt](https://github.com/slackapi/bolt-js) v4
- **AI**: Google Gemini (`@google/genai`)
- **Dev**: tsx (TypeScript 실행기)
