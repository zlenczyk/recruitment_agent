import { z } from "zod";

export const LIMITS = {
  maxMessages: 12,
  maxUserChars: 1000,
  maxAssistantChars: 2000,
} as const;

export const ChatMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1),
});

export const ChatRequestSchema = z
  .strictObject({
    messages: z.array(ChatMessageSchema).min(1).max(LIMITS.maxMessages),
  })
  .superRefine((value, ctx) => {
    value.messages.forEach((message, index) => {
      const max = message.role === "user" ? LIMITS.maxUserChars : LIMITS.maxAssistantChars;
      if (message.content.length > max) {
        ctx.addIssue({
          code: "custom",
          path: ["messages", index, "content"],
          message: `A ${message.role} message can have at most ${max} characters.`,
        });
      }
    });
    if (value.messages.at(-1)?.role !== "user") {
      ctx.addIssue({
        code: "custom",
        path: ["messages"],
        message: "The last message must have the role 'user'.",
      });
    }
  });

export const ChatResponseSchema = z.object({
  reply: z.string(),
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
