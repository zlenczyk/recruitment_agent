import ReactMarkdown from "react-markdown";

// Raw HTML in model output is not rendered (no rehype-raw), images are dropped
// and links open in a new tab without leaking the referrer.
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      disallowedElements={["img"]}
      components={{
        a: ({ href, children: text }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {text}
          </a>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  );
}
