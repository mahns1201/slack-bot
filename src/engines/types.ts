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
  // stateful 엔진이 대화를 구분하는 키. 같은 키면 같은 대화로 이어간다
  conversationKey?: string;
  // 새 대화가 확실할 때 true. 엔진이 이어 쓰기 시도를 건너뛴다
  isNewConversation?: boolean;
};

export type EngineReply = {
  text: string;
  sessionId?: string;
  // 기존 대화를 이어 썼으면 true
  resumed?: boolean;
  toolCalls?: Record<string, number>;
};

export interface Engine {
  readonly name: string;
  // true 면 엔진이 conversationKey 로 대화를 직접 이어간다. 호출부는 history 를 넘기지 않고 상태도 보관하지 않는다
  readonly stateful: boolean;
  ask(request: EngineRequest): Promise<EngineReply>;
}
