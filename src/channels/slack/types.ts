import {ChatTurn} from "../../engines/types";

export type SlackReplyMessage = {
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  subtype?: string;
};

export type Session = {
  history: ChatTurn[];
  threadContext?: string;
  lastReadLimit?: number | "all";
  engineSessionId?: string;
};
