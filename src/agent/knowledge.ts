// Knowledge base of the agent. Imported only by server-side code (the Worker);
// the browser bundle must never import this module.
import cvMarkdown from "../../docs/cv.md?raw";
import notesMarkdown from "../../docs/notes.md?raw";

export const CV_MARKDOWN: string = cvMarkdown;
export const NOTES_MARKDOWN: string = notesMarkdown;
