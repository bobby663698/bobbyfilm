/**
 * The parts of `window.bobbyfilmDesktop` that are this app's own (src/preload-chat.cjs); the parts the copied chat code
 * uses (localAgents, pathForFile) are typed in lib/desktop-bridge.ts.
 */
import type { CommunityItem, ConversationManagerSlot, HostAsk, HostConversationEdit, HostProjectConversations, HostWorkbench, Reference, ReferenceSelection } from 'bobbyfilm/editor-ui/lib/host.ts';
import type { FileChange } from './lib/file-changes';
import type { PartAimBy, PartTabsAsk, PartTabsShown, PartTurn } from 'bobbyfilm/editor-ui/lib/part-tabs.ts';

/* what Editor and the chat say to each other about what the person points at is Editor's own contract (its lib/host.ts,
   lib/references): references, whoever's things they are */
export type { Reference, ReferenceCard, ReferenceImage, ReferenceSelection, EditorCommand } from 'bobbyfilm/editor-ui/lib/host.ts';
/* a project's parts as Editor's tabs show them (a film's timelines): Editor's own record (lib/part-tabs) */
export type { PartAimBy, PartTab, PartTabState, PartTabsAsk, PartTabsShown, PartTurn } from 'bobbyfilm/editor-ui/lib/part-tabs.ts';

export type Theme = 'light' | 'dark';
export interface Project { id: string; name: string; path: string }
/** The chat's column: its side of the window, and the assets over it (`chat`) or above it, the column split (`top`). */
export interface ChatPlacement { side: 'left' | 'right'; libraryDock: 'left' | 'right' | 'bottom' | 'chat' | 'top' }
/** Whether Editor has ffmpeg: the app downloads its own when the computer has none (null: not known yet). */
export type FfmpegState = boolean | null | { state: 'downloading'; progress?: number } | { state: 'failed'; message?: string };
/**
 * Where an update is (src/update-controller.mjs). The chat shows only a ready one, and why Restart had to wait
 * (`error`: 'agent-busy' | 'exporting' | 'install-failed'); a failed check is the menu's to say.
 */
interface AppBridge {
  /** BobbyFilm's own AI memory (src/memory-ipc.mjs); absent on an older shell. */
  memory?: import('./lib/desktop-bridge').DesktopBridge['memory'];
  hello(): Promise<{ platform: string; flavor: string; theme: Theme; language: string; chatOpen: boolean; project: Project | null; selection: ReferenceSelection | null; ffmpeg: FfmpegState; version: string; chatMin: number }>;
  onTheme(listener: (theme: Theme) => void): () => void;
  /** Editor's language (its <html lang>) */
  onLanguage(listener: (language: string) => void): () => void;
  onProject(listener: (project: Project) => void): () => void;
  switchingConversation: () => void;
  publishConversations: (current: HostProjectConversations | null) => void;
  conversationManagerSlot: () => ConversationManagerSlot | null;
  onConversationManagerSlot: (listener: () => void) => () => void;
  conversationTitleSlot: () => HTMLElement | null;
  onConversationTitleSlot: (listener: () => void) => () => void;
  /** the sidebar shows a conversation of this project (null: a new one, `message` its first, which the chat sends;
   *  `draft` words put in its composer to edit, sent only when the person sends them) */
  onSelectConversation: (projectId: string, select: (sessionId: string | null, message?: string, draft?: string) => void) => () => void;
  /**
   * Show a conversation of a project in its tab (null: a new one), from where no project is open: `message`, a new
   * one's first message, sent by that project's chat as it opens (the chat at home, HomeChat).
   */
  openConversation?(projectId: string, sessionId: string | null, message?: string, draft?: string): Promise<unknown>;
  /** start entries plugins declared for the home (P1); empty when none declared one */
  pluginsHome?(): Promise<Array<{ id: string; title: Record<string, string>; home: { label?: Record<string, string>; url?: string; plugin?: string } }>>;
  /** the sidebar changes a conversation of this project: false when it cannot (archived while it works) */
  onEditConversation: (projectId: string, edit: (sessionId: string, edit: HostConversationEdit) => boolean) => () => void;
  workbench(): HostWorkbench | null;
  onWorkbench(listener: (state: HostWorkbench | null) => void): () => void;
  showWorkbench(projectId: string, workbench: string): void;
  setEditorHidden?(projectId: string, hidden: boolean): void;
  onChatOpen(listener: (open: boolean) => void): () => void;
  onEditorBrowser(listener: (state: { state: 'downloading' | 'ready' | 'failed'; message?: string }) => void): () => void;
  onEditorFailed(listener: (message: string) => void): () => void;
  onRefer(listener: (reference: Reference) => void): () => void;
  /** a reference Editor takes out of the message being written again */
  onUnrefer?(listener: (reference: Reference) => void): () => void;
  onFfmpeg(listener: (state: FfmpegState) => void): () => void;
  /** take the person to a reference in Editor */
  showInEditor(reference: Reference): void;
  /** the folder of the project Editor shows when it is a part of this one (a timeline: `timelines/Vertical/`), else '' */
  shownPart?(): string;
  /** the project's parts as Editor's tabs (a film's timelines), the one in front and what turns do to them; null: none */
  partTabs?(): PartTabsShown | null;
  onPartTabs?(listener: (parts: PartTabsShown | null) => void): () => void;
  /** show one of them in Editor */
  showPart?(id: string): void;
  /** the agent's turns running now, each by its project's folder, with its conversation and agent (the tabs show who writes them) */
  setTurnsRunning?(list: ReadonlyArray<PartTurn & { project: string }>): void;
  /** the conversation shown and its agent, and the parts the message being written names (their ids; none: it is for
      the parts the conversation holds, lib/part-tabs); null: no conversation shown. Its tabs say where it is while the
      chat is open */
  setPartAim?(aim: { by: PartAimBy; last?: readonly string[] } | null): void;
  /** what a part's tab asks of the chat: name it in the message, show a turn's conversation, undo a turn's changes */
  onPartAsk?(listener: (ask: PartTabsAsk) => void): () => void;
  /** take the person to what a link of the project names (`film.html#<clip>`, `film.html#t=12.5`, a file), in Editor */
  openInEditor?(link: string): void;
  /** an example's folder on this computer, fetched when needed (a reference to one, as its message is sent) */
  exampleFolder?(id: string): Promise<string>;
  /** the examples over the film (Editor's), to point at one or a part of one, or name a skill */
  /** a folder of this computer picked in the system's dialog: its path, or null when none was */
  pickFolder?(options?: { title?: string; button?: string }): Promise<string | null>;
  /** the Community over the film; `open`: on that skill's or example's page */
  showExamples?(open?: CommunityItem): void;
  /** a skill picked in the examples, to be named in the message */
  /** a skill picked or tried in Editor's skills: named in the message being written (`newConversation`: in a new one) */
  /** a skill picked in Editor's Community: named in the message; `say`, words to say to it, put after it (not sent) */
  onUseSkill?(listener: (skill: { name: string; description: string; title?: string; newConversation?: boolean; say?: string }) => void): () => void;
  /** a question Editor writes for the person (lib/host.ts `ask`): its words in the composer, then its references */
  onAsk?(listener: (request: { text: string; refs: Reference[] }) => void): () => void;
  /** "Add a skill" in the examples */
  onAddSkill?(listener: () => void): () => void;
  /** name a skill in the message being written (as one picked in the examples) */
  useSkill?(skill: { name: string; description: string }): void;
  /** the reference with its picture: what its workbench shows now, for one that asks for it (lib/references `viewer`) */
  withPicture(reference: Reference): Promise<Reference>;
  /** what each link names, as Editor's workbenches describe it (null: none does), for the agent's links in its reply */
  describeInEditor?(links: string[]): Promise<Array<Reference | null>>;
  /** the references of a message about to be sent, finished by their workbenches (what is fetched only then) */
  completeInEditor?(references: Reference[]): Promise<Reference[]>;
  /** light in Editor what a hovered pill points at, without moving there (null: the pointer left it) */
  highlightInEditor(reference: Reference | null): void;
  /** the references of the message being written, in its order: Editor marks them with their numbers ([] once sent) */
  draftRefsInEditor(references: Reference[]): void;
  /** what the pointer is over in Editor (null: nothing it points at): pills pointing at the same thing light up */
  onEditorHover(listener: (reference: Reference | null) => void): () => void;
  /** Project-relative files and folders, including empty folders, for the @ menu. */
  projectFiles(): Promise<{
    files: Array<{ path: string; kind: string; size: number }>;
    pages?: Array<{ path: string; size: number }>;
    others?: Array<{ path: string; kind: string; size: number }>;
    folders?: string[];
    otherFolders?: string[];
    links?: Record<string, { missing?: boolean }>;
  }>;
  onSelection(listener: (selection: ReferenceSelection) => void): () => void;
  setChatWidth(width: number, done?: boolean): void;
  setChatOpen(open: boolean): void;
  /** the project's assets, drawn by Editor over this column while open (main.mjs `assets`) */
  assetsOpen(): boolean;
  assetsOverlay?(): boolean;
  onAssetsOverlay?(listener: (open: boolean) => void): () => void;
  setAssetsOpen(open: boolean): void;
  onAssets(listener: (open: boolean) => void): () => void;
  /** this column's side and where the assets go (in the column, or docked beside it), set from its … menu and kept by
      Editor for every editor */
  placement?(): ChatPlacement;
  onPlacement?(listener: (placement: ChatPlacement) => void): () => void;
  setPlacement?(placement: ChatPlacement): void;
  /** while the assets are open: the composer's height (all the view keeps), and the height beside the way back to the
      chat (over the drawer's middle only); and a menu of ours open (it needs the column) */
  setComposerHeight(px: number, beside?: number): void;
  setMenuOpen(open: boolean): void;
  /** the project's chat record, in its folder: conversations and finished turns (.bobbyfilm/chat), each turn's log (.bobbyfilm/logs) */
  chat: {
    load(project: string): Promise<{ sessions: unknown[]; last: string | null; turns: unknown[] }>;
    saveSessions(project: string, sessions: unknown[], last: string | null): Promise<unknown>;
    /** a conversation deleted: its files to the system's trash (`failed`: those it did not take), then it off the list */
    deleteSession(project: string, sessionId: string): Promise<{ ok: boolean; trashed: string[]; failed: string[] }>;
    saveTurn(project: string, turn: unknown, items: unknown[]): Promise<unknown>;
    /** `since`: where an earlier read stopped (its `at`): only what was written after; nothing new, `{ same: true }` */
    log(project: string, turnId: string, since?: TurnLogAt): Promise<TurnLog | { same: true } | null>;
    reveal(project: string, turnId?: string): Promise<unknown>;
    /** a picture a message's reference points at, kept for its agent: .bobbyfilm/refs/<turn>-<n>.jpg (its path in the project) */
    saveRefImage(project: string, turnId: string, n: number, bytes: ArrayBuffer): Promise<{ path: string }>;
    /** a file pasted into a message (it has no path of its own), kept for its agent: .bobbyfilm/attachments/<name> */
    saveAttachment(project: string, name: string, bytes: ArrayBuffer): Promise<{ path: string }>;
    /** what each path dragged into a message is, where it is (nothing is copied) */
    describePaths(paths: string[]): Promise<Array<{ path: string; folder: boolean; size?: number } | { path: string; error: string }>>;
    /** the turns with a log and no saved record (src/chat-store.mjs unsavedTurns), but those of `except` */
    unsaved?(project: string, except?: string[]): Promise<Array<{ turnId: string; events: TurnLog['events'] }>>;
    /** the project's files as a turn starts, kept by the app; then what the turn changed in them (src/file-changes.mjs),
        `by` the turn's agent and conversation. `undoable`: Editor keeps how the turn found them in the project's history
        (history-turns.mjs), which `undo` takes back whenever, keeping what changed since (`kept`: files whose changes
        made since stand) */
    /** `session`: the conversation the turn is in, so Editor knows whose each write is while several work at once */
    snapshot(project: string, turnId: string, recover?: boolean, session?: string): Promise<unknown>;
    changes(project: string, turnId: string, by?: { agent?: string; session?: string }): Promise<{ files: FileChange[]; cut: boolean; undoable?: boolean } | null>;
    undo?(project: string, turnId: string): Promise<{ ok: true; restored: number; missed: string[]; kept: string[]; shared?: string[]; used?: string[] } | { ok: false; code: 'gone' | 'failed'; error?: string }>;
  };
  /** what an agent's command asks before it spends (a video clip), and what it tells the person (a provider with no
      balance left), worded by Editor: shown above the composer until answered; the command waits for a question */
  asks: { get(): HostAsk[]; onChange(listener: (asks: HostAsk[]) => void): () => void; answer(id: string, allow: boolean, feedback?: string): void };
  /** the composer's Skills button (apps/desktop/src/skills-ipc.mjs) */
  skills: {
    list(project: string, agent: string): Promise<SkillListing>;
    /** the skills a message names, as its agent reads each (its folder and its SKILL.md whole) */
    texts(project: string, agent: string, names: string[]): Promise<Array<{ name: string; text: string }>>;
    /** one of the agent's own skills let into BobbyFilm, or not */
    allow(agent: string, name: string, allowed: boolean): Promise<{ ok: boolean }>;
    /** BobbyFilm's skills changed (one added, or turned on or off): the agents' sessions take them up */
    changed?(): Promise<unknown>;
    /** a GitHub or GitLab address fetched to be looked at; then kept (`commit`) or let go (`discard`) */
    preview(url: string): Promise<{ ok: true; id: string; skills: SkillPreview[] } | { ok: false; error: string }>;
    /** a folder on this computer looked at where it is: one dropped (its path), or null: picked in the system's dialog
        with these words (cancelled: nothing to show) */
    previewFolder(path: string | null, words?: { title: string; button: string }): Promise<{ ok: true; id: string; skills: SkillPreview[] } | { ok: false; error: string } | { ok: false; cancelled: true }>;
    commit(id: string, covers?: Record<string, string>): Promise<{ ok: true; skills: SkillInfo[] } | { ok: false; error: string }>;
    discard(id: string): Promise<unknown>;
    reveal(): Promise<unknown>;
  };
  /** Settings → Developer: `logs`, each turn shows its full log; `changes`, what it changed in the files, under its reply */
  developer: { get(): Promise<DeveloperPrefs>; onChange(listener: (prefs: DeveloperPrefs) => void): () => void };
}

export interface DeveloperPrefs { logs: boolean; changes: boolean }

/** One of BobbyFilm's skills: the project's, the person's own, or official (bobbyfilm/src/skills.mjs). */
export interface SkillInfo {
  name: string;
  description: string;
  source: 'project' | 'mine' | 'official';
  folder: string;
  /** what it brings that an agent could run */
  scripts: string[];
  /** the places with a skill of the same name it takes the place of */
  over?: Array<'project' | 'mine' | 'official'>;
  /** how people see it (its bobbyfilm.json): title, summary and who it is for and what it does, by language */
  shown?: { title: Record<string, string>; summary: Record<string, string>; details?: Record<string, string> };
}

/** A skill offered as a card: its cover's address, and its title by language (none: its name). */

/** A skill fetched from an address, before it is kept: `replaces`, one of the person's has its name. */
export interface SkillPreview { name: string; description: string; scripts: string[]; size: number; replaces: boolean }

/** A skill the person installed in their agent themselves, let into BobbyFilm or not. */
export interface OwnSkill { name: string; description: string; folder: string; allowed: boolean }

export interface SkillListing {
  bobbyfilm: SkillInfo[];
  /** `filtered`: the agent's own are hidden unless let in; otherwise it has them all, as in its own terminal */
  own: { agent: string; filtered: boolean; skills: OwnSkill[] };
  /** the person's own skills folder */
  mine: string;
}

/** A question about spending, as Editor words it. */

/** Where a read of a turn's log stopped: bytes into its events and its model requests, and which model log it was. */
export interface TurnLogAt { events: number; calls: number; callsFile: number }

/**
 * A turn's log as the app wrote it (src/chat-store.mjs readLog): one event a line, each with its time `t` (ms); the
 * pictures' bytes left out (a picture: its type, size and file). Read with `since`: only what is new, unless `whole`.
 */
export interface TurnLog {
  file: string;
  /** too long to read whole: its first event and its last ones */
  cut: boolean;
  /** the events are the log's (not only those after `since`), and so (`callsWhole`) the requests */
  whole: boolean;
  events: Array<{ t: number; kind: string; [field: string]: unknown }>;
  /** the requests the model got and its answers, each only what is new since the one before (lib/model-calls.ts) */
  calls: unknown[];
  callsWhole: boolean;
  /** the model log grew too long: its later requests were not kept */
  callsCut: boolean;
  at: TurnLogAt;
}

export const app = (window as unknown as { bobbyfilmDesktop: AppBridge }).bobbyfilmDesktop;

export interface SpendAsk { id: string; title: string; body: string | null; allowLabel: string; denyLabel: string }

/** Where a read of a turn's log stopped: bytes into its events and its model requests, and which model log it was. */
export interface TurnLogAt { events: number; calls: number; callsFile: number }

/**
 * A turn's log as the app wrote it (src/chat-store.mjs readLog): one event a line, each with its time `t` (ms); the
 * pictures' bytes left out (a picture: its type, size and file). Read with `since`: only what is new, unless `whole`.
 */
export interface TurnLog {
  file: string;
  /** too long to read whole: its first event and its last ones */
  cut: boolean;
  /** the events are the log's (not only those after `since`), and so (`callsWhole`) the requests */
  whole: boolean;
  events: Array<{ t: number; kind: string; [field: string]: unknown }>;
  /** the requests the model got and its answers, each only what is new since the one before (lib/model-calls.ts) */
  calls: unknown[];
  callsWhole: boolean;
  /** the model log grew too long: its later requests were not kept */
  callsCut: boolean;
  at: TurnLogAt;
}
