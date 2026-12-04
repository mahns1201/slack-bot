export type ReadIntent = {
  shouldRead: boolean;
  limit?: number;
};

export type Soul = {
  name: string;
  buildSystemPrompt: () => string;
  systemText: {
    channelNotAllowed: string;
    noThreadContext: string;
    loading: string;
    // 같은 스레드에서 앞선 요청을 처리하는 중에 새 멘션이 왔을 때 보내는 답
    busy: string;
    // 엔진이 빈 답을 돌려줬을 때 대신 보내는 답
    emptyAnswer: string;
    // 내용 없이 멘션만 했을 때 엔진에 대신 보내는 요청
    emptyMention: string;
  };
  // 프롬프트 앞부분 (시스템 프롬프트, thread 문맥) 뒤에 붙이는 모델 쪽 응답. 엔진이 대화 형식으로 프롬프트를 짤 때 쓴다
  primerReplies: {
    systemPrompt: string;
    threadContext: string;
  };
  // thread 를 읽은 직후 엔진에 보내는 요청. limit 이 없으면 전체를 읽은 경우
  buildThreadReadPrompt: (limit?: number) => string;
  // 처리 중 오류가 났을 때 보내는 답. message 는 오류 메시지 원문
  formatError: (message: string) => string;
  parseReadIntent?: (text: string) => ReadIntent;
  isThreadBasedQuery?: (text: string) => boolean;
};
