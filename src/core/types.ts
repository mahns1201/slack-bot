export type SlackReplyMessage = {
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  subtype?: string;
};

export type ChatTurn = {
  role: "user" | "model";
  text: string;
};

export type Session = {
  history: ChatTurn[];
  threadContext?: string;
  lastReadLimit?: number | "all";
  cliSessionId?: string;
};

export type Engine = "api" | "cli";

export type ReadIntent = {
  shouldRead: boolean;
  limit?: number;
};

export type PersonaConfig = {
  buildSystemPrompt: () => string;
  systemText: {
    channelNotAllowed: string;
    noThreadContext: string;
    working: string;
  };
  parseReadIntent?: (text: string) => ReadIntent;
  isThreadBasedQuery?: (text: string) => boolean;
};
