export type LlmRole = "system" | "user" | "assistant";

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export type ReasoningEffort = "none" | "low" | "medium" | "high";

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmResult {
  text: string;
  usage?: LlmUsage;
}

export interface LlmClient {
  readonly model: string;
  complete(messages: LlmMessage[], options: { maxTokens: number }): Promise<LlmResult>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly kind: "quota" | "upstream",
  ) {
    super(message);
  }
}

/** Normalises the different response shapes returned by Workers AI models. */
export function extractText(result: unknown): string {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  const r = result as Record<string, any>;
  if (typeof r.response === "string") return r.response;
  if (typeof r.output_text === "string") return r.output_text;
  const content = r.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(r.output)) {
    return r.output
      .filter((item: any) => item?.type === "message")
      .flatMap((item: any) => item.content ?? [])
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function extractUsage(result: unknown): LlmUsage | undefined {
  const usage = (result as Record<string, any> | null)?.usage;
  if (!usage) return undefined;
  const inputTokens = usage.prompt_tokens ?? usage.input_tokens;
  const outputTokens = usage.completion_tokens ?? usage.output_tokens;
  if (typeof inputTokens !== "number" || typeof outputTokens !== "number") return undefined;
  return { inputTokens, outputTokens };
}

/** LLM client backed by the Workers AI binding: no API key is involved. */
export function workersAiClient(
  ai: Ai,
  model: string,
  reasoningEffort: ReasoningEffort = "low",
): LlmClient {
  return {
    model,
    async complete(messages, { maxTokens }) {
      let result: unknown;
      try {
        result = await ai.run(model as keyof AiModels, {
          messages,
          max_tokens: maxTokens,
          temperature: 0.2,
          // "none" disables thinking on models that support it (e.g. Gemma); others get an effort level.
          ...(reasoningEffort === "none"
            ? { chat_template_kwargs: { enable_thinking: false } }
            : { reasoning_effort: reasoningEffort }),
        } as never);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Workers AI reports an exhausted free allocation with error code 4006.
        const kind = /4006|neurons|quota|allocation/i.test(message) ? "quota" : "upstream";
        throw new LlmError(message, kind);
      }
      const text = extractText(result).trim();
      if (!text) throw new LlmError("Empty response from the model.", "upstream");
      return { text, usage: extractUsage(result) };
    },
  };
}
