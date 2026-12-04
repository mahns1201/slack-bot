import {Engine} from "../engines/types";
import {Soul} from "../souls/types";
import {startSlack} from "./slack/app";

export type StartChannel = (soul: Soul, engine: Engine) => Promise<void>;

export const channels: Record<string, StartChannel> = {
  slack: startSlack
};
