export interface Message {
  role: "user" | "assistant";
  content: string;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const MAX_HISTORY = 12;
const MAX_ASSISTANT_CHARS = 2000;

async function request(path: string, code: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${code}` },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // Non-JSON error body: keep the generic message.
    }
    throw new ApiRequestError(message, response.status);
  }
  return response;
}

export async function fetchCv(code: string): Promise<string> {
  return (await request("/api/v1/cv", code)).text();
}

export async function fetchNotes(code: string): Promise<string> {
  return (await request("/api/v1/notes", code)).text();
}

export async function sendChat(code: string, history: Message[]): Promise<string> {
  // The API accepts at most 12 messages and expects the last one from the user.
  let messages = history.slice(-MAX_HISTORY);
  while (messages.length > 0 && messages[0].role !== "user") messages = messages.slice(1);
  messages = messages.map((m) =>
    m.role === "assistant" && m.content.length > MAX_ASSISTANT_CHARS
      ? { ...m, content: m.content.slice(0, MAX_ASSISTANT_CHARS) }
      : m,
  );
  const response = await request("/api/v1/chat", code, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  return ((await response.json()) as { reply: string }).reply;
}
