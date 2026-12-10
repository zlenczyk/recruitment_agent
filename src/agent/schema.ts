import { z } from "zod";

export const LIMITS = {
  maxMessages: 12,
  maxUserChars: 1000,
  // Replies are capped at this length too (see agent.ts), so a client can always send them back.
  maxAssistantChars: 4000,
} as const;

const content = (role: "user" | "assistant", max: number) => {
  const label = role === "user" ? "A user message" : "An assistant message";
  return z
    .string()
    .trim()
    .min(1, `${label} cannot be empty.`)
    .max(max, `${label} can have at most ${max} characters.`);
};

export const ChatMessageSchema = z.discriminatedUnion("role", [
  z.strictObject({ role: z.literal("user"), content: content("user", LIMITS.maxUserChars) }),
  z.strictObject({ role: z.literal("assistant"), content: content("assistant", LIMITS.maxAssistantChars) }),
]);

export const ChatRequestSchema = z
  .strictObject({
    messages: z.array(ChatMessageSchema).min(1).max(LIMITS.maxMessages),
  })
  .refine((value) => value.messages.at(-1)?.role === "user", {
    path: ["messages"],
    message: "The last message must have the role 'user'.",
  });

export const ChatResponseSchema = z.object({
  reply: z.string().max(LIMITS.maxAssistantChars),
});

export const ErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type ChatResponse = z.infer<typeof ChatResponseSchema>;
