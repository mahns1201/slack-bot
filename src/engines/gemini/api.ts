import {GoogleGenAI} from "@google/genai";
import {Engine, EngineRequest} from "../types";

export type GeminiApiConfig = {
  apiKey: string;
  model: string;
};

type ContentPart = {role: "user" | "model"; parts: Array<{text: string}>};

const DEFAULT_PRIMER_REPLIES = {systemPrompt: "알겠습니다.", threadContext: "문맥을 확인했습니다."};

export function buildContents(request: EngineRequest): ContentPart[] {
  const primer = request.primerReplies ?? DEFAULT_PRIMER_REPLIES;
  const contents: ContentPart[] = [
    {role: "user", parts: [{text: request.systemPrompt}]},
    {role: "model", parts: [{text: primer.systemPrompt}]}
  ];

  if (request.threadContext) {
    contents.push({role: "user", parts: [{text: `[참고용 thread 문맥]\n${request.threadContext}`}]});
    contents.push({role: "model", parts: [{text: primer.threadContext}]});
  }

  for (const item of request.history ?? []) {
    contents.push({role: item.role, parts: [{text: item.text}]});
  }

  contents.push({role: "user", parts: [{text: request.userAsk}]});

  return contents;
}

export function createGeminiApiEngine(config: GeminiApiConfig): Engine {
  const ai = new GoogleGenAI({apiKey: config.apiKey});

  return {
    name: `gemini-api (${config.model})`,
    stateful: false,
    async ask(request) {
      const response = await ai.models.generateContent({
        model: config.model,
        contents: buildContents(request)
      });

      return {text: response.text?.trim() || ""};
    }
  };
}
