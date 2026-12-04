import {GoogleGenAI} from "@google/genai";
import {ChatTurn} from "./types";

type ContentPart = {role: "user" | "model"; parts: Array<{text: string}>};

export function buildContents(
  buildSystemPrompt: () => string,
  history: ChatTurn[],
  threadContext: string | undefined,
  userAsk: string
): ContentPart[] {
  const contents: ContentPart[] = [
    {role: "user", parts: [{text: buildSystemPrompt()}]},
    {role: "model", parts: [{text: "전하, 신이 받들어 아뢰겠사옵니다."}]}
  ];

  if (threadContext) {
    contents.push({role: "user", parts: [{text: `[참고용 thread 문맥]\n${threadContext}`}]});
    contents.push({role: "model", parts: [{text: "전하, 하명하신 문맥을 익혀 두었사옵니다."}]});
  }

  for (const item of history) {
    contents.push({role: item.role, parts: [{text: item.text}]});
  }

  contents.push({role: "user", parts: [{text: userAsk}]});

  return contents;
}

export async function askGemini(
  ai: GoogleGenAI,
  model: string,
  buildSystemPrompt: () => string,
  params: {
    history: ChatTurn[];
    threadContext?: string;
    userAsk: string;
  }
): Promise<string> {
  const response = await ai.models.generateContent({
    model,
    contents: buildContents(buildSystemPrompt, params.history, params.threadContext, params.userAsk)
  });

  return response.text?.trim() || "전하, 마땅한 답을 아뢰지 못하였사옵니다.";
}
