import { LIMITS, type ChatMessage } from "./schema";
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
  // Keep every reply within the history limit so clients can always send it back.
  const reply =
    result.text.length > LIMITS.maxAssistantChars
      ? `${result.text.slice(0, LIMITS.maxAssistantChars - 1).trimEnd()}…`
      : result.text;
  return { reply, usage: result.usage };
}
