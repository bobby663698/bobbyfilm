/**
 * The project as Editor has it, read through Editor's own API (this page is Editor's, so the API is ours too): where its
 * files are served from, for audio links in replies; and what Editor kept of the person's changes for the agent.
 */
import React from 'react';

/** how long a read may take before it is given up */
const READ_WAIT_MS = 4000;
/** the project folder is read while Editor and Vite are still warming up, so give it more room */
const PROJECT_READ_WAIT_MS = 10_000;

/** The current project's file-serving URL, passed down by ChatPane after reading Editor's project API. */
export const ProjectFolderContext = React.createContext<string | null>(null);

/** The project's file-serving URL. */
export async function readEditorProject(projectId: string): Promise<string | null> {
  /* the page can open before Editor's API answers (a cold start, or Vite optimizing dependencies): try once more */
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PROJECT_READ_WAIT_MS);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { signal: stop.signal });
      if (res.ok) {
        const { folder } = await res.json() as { folder?: string };
        if (typeof folder === 'string') return folder;
      }
    } catch {
      /* try once more */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * What the person changed in Editor while the agent worked that its writes would have undone, kept by Editor, as a
 * block for the next message to the agent of `conversation` (empty when nothing), and `said`, to call once the agent
 * has the message (its turn started): only then does Editor count it told. Editor gives it once to each agent: to its
 * `bobbyfilm` commands or here, whichever asks first.
 */
export async function keptNote(projectId: string, conversation: string): Promise<{ text: string; said: () => void }> {
  const none = { text: '', said: () => {} };
  try {
    const agent = encodeURIComponent(`app:${conversation}`);
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/kept?agent=${agent}`, { signal: AbortSignal.timeout(READ_WAIT_MS) });
    if (!res.ok) return none;
    const { id, line } = await res.json() as { id?: string; line?: string | null };
    if (!line || !id) return none;
    const said = () => {
      void fetch('/api/kept/said', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {});
    };
    return { text: `\n\n<editor_note>${line}</editor_note>`, said };
  } catch {
    return none;
  }
}
