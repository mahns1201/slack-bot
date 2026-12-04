export type ChatTurn = {
  role: "user" | "model";
  text: string;
};

export type EngineRequest = {
  systemPrompt: string;
  // 대화 형식으로 프롬프트를 짜는 엔진이 시스템 프롬프트·문맥 뒤에 붙이는 모델 쪽 응답. 없으면 엔진 기본값
  primerReplies?: {systemPrompt: string; threadContext: string};
  userAsk: string;
  history?: ChatTurn[];
  threadContext?: string;
  sessionId?: string;
};

export type EngineReply = {
  text: string;
  sessionId?: string;
  toolCalls?: Record<string, number>;
};

export interface Engine {
  readonly name: string;
  // true 면 엔진이 sessionId 로 대화를 직접 이어간다. 호출부는 history 를 넘기지 않고 sessionId 만 보관한다
  readonly stateful: boolean;
  ask(request: EngineRequest): Promise<EngineReply>;
}
