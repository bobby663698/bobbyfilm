/* Nothing here is needed until wireDesktop starts after the first window is visible.
   Keep the registrations in the main process and load their dependencies together. */
export { gatherAppReport } from './app-report.mjs';
export { applicationMenuTemplate } from './menu.mjs';
export { registerLocalAgentIpc } from './local-agents-ipc.mjs';
export { deleteConversation, loadChat, readSessions, saveSessions, saveTurn } from './chat-store.mjs';
export { registerMemoryIpc } from './memory-ipc.mjs';
export { forkConversation } from './conversation-fork.mjs';
export { navigationSessions } from './session-navigation.mjs';
export { registerSkillsIpc } from './skills-ipc.mjs';
export { createRoster } from './agent-roster.mjs';
export { createBobbyFilmAgent } from './bobbyfilm-agent.mjs';
export { createAgentCatalogs } from './agent-catalogs.mjs';
export { createAgentUpdates } from './agent-updates.mjs';
export { agentUsage, forgetAgentUsage } from './agent-usage.mjs';
export { installBobbyfilmCommand } from './bobbyfilm-command.mjs';
export { createBrowser } from './browser.mjs';
export { createBrowserDoor } from './browser-door.mjs';
export { driverOf } from './browser-drive.mjs';
