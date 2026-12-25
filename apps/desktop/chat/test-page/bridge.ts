/**
 * DS22 test page: the chat's side of the desktop shell (window.bobbyfilmDesktop, apps/desktop/shell/bridge.ts)
 * as a stand-in the test drives. The chat itself is the real one (../src/mount.tsx): its composer, turns and
 * local-agent state machine run unchanged. Only the agent behind the bridge is scripted: `prompt` stays
 * pending until the test ends the turn or the chat cancels it.
 */

export interface Ds22Probe {
  startCalls: Array<{ agent: string; cwd: string }>;
  promptCalls: Array<{ key: string; text: string; turnId?: string }>;
  cancelCalls: Array<{ key: string; turnId?: string }>;
  /** end the running turn as the agent would (stopReason: end_turn) */
  finishTurn(): void;
  /** end the running turn with an error */
  failPrompt(message: string): void;
  eventListeners: number;
}

declare global {
  interface Window {
    __ds22: Ds22Probe;
  }
}

export function installBridge(): void {
  const hello = {
    platform: 'win32',
    flavor: 'test',
    theme: 'dark' as const,
    language: 'en',
    chatOpen: true,
    project: { id: 'ds22-project', name: 'DS22 Chat', path: 'C:/ds22/project' },
    selection: null,
    ffmpeg: true,
    version: '2.0.2-test',
    chatMin: 340,
  };
  const roster = [{ id: 'claude', name: 'Claude Code', shown: true, status: 'ready' }];
  const sessionInfo = {
    sessionId: 'ds22-agent-session',
    resumed: false,
    agentInfo: { name: 'Test Agent' },
    authMethods: [],
    mcp: false,
    models: null,
    modes: null,
    configOptions: null,
  };
  const emptyAsks: unknown[] = [];
  const listeners = new Set<(event: unknown) => void>();
  let pending: { resolve: (value: unknown) => void } | null = null;

  const probe: Ds22Probe = {
    startCalls: [],
    promptCalls: [],
    cancelCalls: [],
    finishTurn() {
      const now = pending;
      pending = null;
      now?.resolve({ ok: true, stopReason: 'end_turn' });
    },
    failPrompt(message: string) {
      const now = pending;
      pending = null;
      now?.resolve({ ok: false, error: message });
    },
    eventListeners: 0,
  };
  window.__ds22 = probe;

  const stop = () => () => {};
  const noop = () => {};
  /* one object for every read: useSyncExternalStore compares snapshots by identity */
  const placement = { side: 'left', libraryDock: 'left' };
  const chat = {
    load: async () => ({ sessions: [], last: null, turns: [] }),
    saveSessions: async () => ({}),
    saveTurn: async () => ({}),
    deleteSession: async () => ({ ok: true, trashed: [], failed: [] }),
    log: async () => null,
    reveal: async () => ({}),
    saveRefImage: async () => ({ path: '' }),
    saveAttachment: async () => ({ path: '' }),
    describePaths: async (paths: string[]) => paths.map((path) => ({ path, folder: false, size: 0 })),
    unsaved: async () => [],
    snapshot: async () => ({}),
    changes: async () => ({ files: [], cut: false }),
    undo: async () => ({ ok: true, restored: 0, missed: [], kept: [] }),
  };
  const localAgents = {
    list: async () => [],
    probe: async () => ({ ok: false, error: 'not used in the DS22 page' }),
    start: async (agent: string, cwd: string) => {
      probe.startCalls.push({ agent, cwd });
      return { ok: true, key: 'ds22-key', info: sessionInfo };
    },
    prompt: (key: string, text: string, meta?: { turnId?: string }) => {
      probe.promptCalls.push({ key, text, turnId: meta?.turnId });
      return new Promise((resolve) => { pending = { resolve }; });
    },
    running: async () => [],
    ack: async () => ({ ok: true }),
    steer: async () => ({ ok: false, outcome: 'unsupported' }),
    adopt: async () => ({ ok: true }),
    cancel: async (key: string, turnId?: string) => {
      probe.cancelCalls.push({ key, turnId });
      const now = pending;
      pending = null;
      now?.resolve({ ok: true, stopReason: 'cancelled' });
      return { ok: true };
    },
    setOption: async () => ({ ok: true }),
    answerPermission: async () => ({ ok: true }),
    answerQuestion: async () => ({ ok: true }),
    close: async () => ({ ok: true }),
    onEvent: (listener: (event: unknown) => void) => {
      listeners.add(listener);
      probe.eventListeners = listeners.size;
      return () => {
        listeners.delete(listener);
        probe.eventListeners = listeners.size;
      };
    },
  };

  (window as unknown as { bobbyfilmDesktop: unknown }).bobbyfilmDesktop = {
    version: '2.0.2-test',
    bridgeVersion: '1',
    platform: 'win32',
    hello: async () => hello,
    onTheme: stop,
    onLanguage: stop,
    onProject: stop,
    onSelection: stop,
    onFfmpeg: stop,
    onEditorBrowser: stop,
    onEditorFailed: stop,
    onAssets: stop,
    onAssetsOverlay: stop,
    onChatOpen: stop,
    onWorkbench: stop,
    onConversationManagerSlot: stop,
    onConversationTitleSlot: stop,
    onEditorHover: stop,
    onRefer: stop,
    onUnrefer: stop,
    onAsk: stop,
    onUseSkill: stop,
    onAddSkill: stop,
    onPartAsk: stop,
    onPlacement: stop,
    onSelectConversation: stop,
    onEditConversation: stop,
    switchingConversation: noop,
    publishConversations: noop,
    showWorkbench: noop,
    showInEditor: noop,
    highlightInEditor: noop,
    draftRefsInEditor: noop,
    setChatWidth: noop,
    setChatOpen: noop,
    setComposerHeight: noop,
    setMenuOpen: noop,
    setAssetsOpen: noop,
    setTurnsRunning: noop,
    setPartAim: noop,
    setPlacement: noop,
    assetsOpen: () => false,
    assetsOverlay: () => false,
    placement: () => placement,
    workbench: () => null,
    conversationManagerSlot: () => null,
    conversationTitleSlot: () => null,
    shownPart: () => '',
    partTabs: () => null,
    projectFiles: async () => ({ files: [], pages: [], others: [], folders: [], otherFolders: [] }),
    withPicture: async (ref: unknown) => ref,
    completeInEditor: async (refs: unknown) => refs,
    describeInEditor: async (links: string[]) => links.map(() => null),
    pickFolder: async () => null,
    chat,
    asks: { get: () => emptyAsks, onChange: stop, answer: noop },
    skills: {
      list: async () => ({ bobbyfilm: [], own: { agent: 'claude', filtered: false, skills: [] }, mine: '' }),
      texts: async () => [],
      allow: async () => ({ ok: true }),
      changed: async () => ({}),
      preview: async () => ({ ok: false, error: 'none' }),
      previewFolder: async () => ({ ok: false, error: 'none' }),
      commit: async () => ({ ok: false, error: 'none' }),
      discard: async () => ({}),
      reveal: async () => ({}),
    },
    developer: { get: async () => ({ logs: false, changes: false }), onChange: stop },
    agents: { list: async () => roster, onChange: stop, refreshModels: async () => ({ ok: true }) },
    localAgents,
    revealPath: async () => {},
    openSettings: noop,
  };
}
