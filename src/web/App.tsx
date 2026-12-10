import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiRequestError, MAX_HISTORY, fetchCv, fetchNotes, sendChat, type Message } from "./api";
import { Markdown } from "./Markdown";

const STORAGE_KEY = "accessCode";
const MAX_INPUT = 1000;
const LINKEDIN_URL = "https://linkedin.com/in/zuzanna-lenczyk-wasowska";
const GITHUB_URL = "https://github.com/zlenczyk";

const EXAMPLE_QUESTIONS = [
  "What is her experience with Cloudflare?",
  "Has she worked with AI agents and LLMs?",
  "What are her salary expectations and availability?",
  "Jakie ma ograniczenia i czego nie umie?",
];

interface Documents {
  cv: string;
  notes: string;
}

async function fetchDocuments(code: string): Promise<Documents> {
  const [cv, notes] = await Promise.all([fetchCv(code), fetchNotes(code)]);
  return { cv, notes };
}

export function App() {
  const [code, setCode] = useState<string | null>(() => sessionStorage.getItem(STORAGE_KEY));
  const [docs, setDocs] = useState<Documents | null>(null);

  useEffect(() => {
    if (!code || docs) return;
    fetchDocuments(code)
      .then(setDocs)
      .catch(() => {
        sessionStorage.removeItem(STORAGE_KEY);
        setCode(null);
      });
  }, [code, docs]);

  const signIn = (newCode: string, newDocs: Documents) => {
    sessionStorage.setItem(STORAGE_KEY, newCode);
    setDocs(newDocs);
    setCode(newCode);
  };

  const signOut = () => {
    sessionStorage.removeItem(STORAGE_KEY);
    setCode(null);
    setDocs(null);
  };

  const signedIn = Boolean(code && docs);

  return (
    <div className="page">
      <header className="header">
        <div className="intro">
          <h1>Zuzanna Lenczyk-Wąsowska</h1>
          <p className="role">Full-stack software engineer</p>
          <p className="subtitle">
            This assistant answers recruiters' questions about Zuzanna's experience, projects, skills, limitations and
            work preferences.
          </p>
          <p className="links">
            <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
              LinkedIn
            </a>
            <span aria-hidden="true"> · </span>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </p>
          {signedIn && (
            <p className="source-info">
              Answers are based on Zuzanna's CV and additional notes – both available{" "}
              <span className="wide-only">on the right</span>
              <span className="narrow-only">below</span>.
            </p>
          )}
        </div>
        {signedIn && (
          <button type="button" className="secondary" onClick={signOut}>
            Sign out
          </button>
        )}
      </header>
      {code && docs ? (
        <main className="layout">
          <Chat code={code} onUnauthorized={signOut} />
          <DocumentsPanel docs={docs} />
        </main>
      ) : (
        <AccessGate onSuccess={signIn} />
      )}
    </div>
  );
}

function AccessGate({ onSuccess }: { onSuccess: (code: string, docs: Documents) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      onSuccess(trimmed, await fetchDocuments(trimmed));
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.status === 401
          ? "This access code is invalid, expired or revoked."
          : "Could not verify the code. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="gate">
      <form onSubmit={submit} className="card">
        <h2>Access code</h2>
        <p>Enter the access code you received to chat with the assistant and see the CV and additional notes.</p>
        <label htmlFor="code">Access code</label>
        <input
          id="code"
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "code-error" : undefined}
        />
        {error && (
          <p id="code-error" className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !value.trim()}>
          {busy ? "Checking…" : "Continue"}
        </button>
      </form>
    </main>
  );
}

function DocumentsPanel({ docs }: { docs: Documents }) {
  const [tab, setTab] = useState<"cv" | "notes">("cv");
  const tabs = [
    { id: "cv", label: "CV" },
    { id: "notes", label: "Additional notes" },
  ] as const;

  return (
    <aside className="docs" aria-label="Documents">
      <div role="tablist" aria-label="Documents" className="tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className={tab === t.id ? "tab active" : "tab"}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="markdown">
        {tab === "cv" && (
          <p className="notice">
            This is a shortened version without private contact details. Recruiters can contact Zuzanna directly via{" "}
            <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
              LinkedIn
            </a>
            .
          </p>
        )}
        <Markdown>{tab === "cv" ? docs.cv : docs.notes}</Markdown>
      </div>
    </aside>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard not available: ignore.
    }
  };
  return (
    <button type="button" className="copy" onClick={copy} aria-label="Copy answer">
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function Chat({ code, onUnauthorized }: { code: string; onUnauthorized: () => void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    const history: Message[] = [...messages, { role: "user", content: text }];
    setMessages(history);
    setInput("");
    setBusy(true);
    setError(null);
    try {
      const reply = await sendChat(code, history);
      setMessages([...history, { role: "assistant", content: reply }]);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) return onUnauthorized();
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(input);
    }
  };

  return (
    <section className="chat" aria-label="Chat">
      <div className="messages" aria-live="polite">
        {messages.length === 0 && (
          <div className="examples">
            <p className="hint">Ask a question in any language, or try one of these:</p>
            <ul>
              {EXAMPLE_QUESTIONS.map((q) => (
                <li key={q}>
                  <button type="button" className="example" onClick={() => void send(q)} disabled={busy}>
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((message, i) => (
          <div key={i} className={`message ${message.role}`}>
            <span className="sr-only">{message.role === "user" ? "You:" : "Assistant:"}</span>
            {message.role === "assistant" ? (
              <>
                <Markdown>{message.content}</Markdown>
                <CopyButton text={message.content} />
              </>
            ) : (
              <p>{message.content}</p>
            )}
          </div>
        ))}
        {messages.length >= MAX_HISTORY && (
          <p className="hint">Only the last {MAX_HISTORY} messages are sent as context, so older ones are no longer used.</p>
        )}
        {busy && <p className="hint">The assistant is typing…</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <div className="composer-row">
          <label htmlFor="question" className="sr-only">
            Your question
          </label>
          <textarea
            id="question"
            rows={2}
            maxLength={MAX_INPUT}
            placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            aria-describedby="privacy-note"
          />
          <button type="submit" disabled={busy || !input.trim()}>
            Send
          </button>
        </div>
        <p id="privacy-note" className="privacy">
          Please don't share personal data in this chat.
        </p>
      </form>
    </section>
  );
}
