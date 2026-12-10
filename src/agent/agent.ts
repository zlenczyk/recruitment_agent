import type { ChatMessage } from "./schema";
import type { LlmClient, LlmUsage } from "./llm";
import { buildSystemPrompt } from "./prompt";

export interface AnswerDeps {
  llm: LlmClient;
  today: Date;
  maxTokens: number;
}

export interface AnswerResult {
  reply: string;
  usage?: LlmUsage;
}

/**
 * Answers the conversation as Zuzanna's recruitment assistant.
 * Transport-agnostic: used by the REST layer and reusable by a future MCP layer.
 */
export async function answer(messages: ChatMessage[], deps: AnswerDeps): Promise<AnswerResult> {
  const system = buildSystemPrompt({ today: deps.today });
  const result = await deps.llm.complete(
    [{ role: "system", content: system }, ...messages],
    { maxTokens: deps.maxTokens },
  );
  return { reply: result.text, usage: result.usage };
}
