import {EngineConfig} from "../config";
import {createGeminiApiEngine} from "./gemini/api";
import {createGeminiCliEngine} from "./gemini/cli";
import {Engine} from "./types";

export function createEngine(config: EngineConfig): Engine {
  switch (config.kind) {
    case "api":
      return createGeminiApiEngine(config);
    case "cli":
      return createGeminiCliEngine(config);
  }
}
