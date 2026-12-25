/**
 * A plugin's own routes, for its element in the editor's page: what its server code answers under
 * `/api/plugins/<id>/…`. bobbyfilm's own plugins' is their `server.mjs` (editor/server/plugin-servers.mjs); a plugin
 * someone made has its program (its package.json's `scripts.start`, editor/server/plugin-programs.mjs), started for the
 * project named (`project`) once the person lets it run, and named by its uid (`local/grade`). Called as the editor
 * calls Editor (api.ts): from the editor's own origin, so the key travels as the cookie Editor set, and a refusal is an
 * ApiError with its status.
 *
 *   const notes = pluginApi('notes');
 *   const { text } = await notes.get<{ text: string }>(`projects/${encodeURIComponent(projectId)}/note`);
 *   const stop = notes.events(projectId, (data) => { … });
 *
 * A path is the route's, without the leading `/`, each part a project's id included encoded by the caller.
 */
import { call, projectEvents } from '../api';

export interface PluginApi {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
  /** What the plugin's server code tells the pages of a project (its `editor.emit`); returns how to stop listening. */
  events(projectId: string, on: (data: unknown) => void): () => void;
  /**
   * The route as Editor's own `call` takes it (a method, a JSON body, a signal, a cache mode), under this plugin's
   * prefix: for a caller that polls or cancels (`GET batches/:id` with a signal and `no-store`), which `get`/`post` alone
   * cannot say. The path is the route's, as for the methods above.
   */
  request<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T>;
}

/** The routes of the plugin `id` (an own plugin's id, or the uid of one someone made); `project`: the project they are for. */
export function pluginApi(id: string, { project }: { project?: string } = {}): PluginApi {
  const at = (path: string) => `plugins/${encodeURIComponent(id)}/${path.replace(/^\/+/, '')}`;
  const headers: Record<string, string> = project ? { 'x-bobbyfilm-project': project } : {};
  return {
    get: <T>(path: string) => call<T>(at(path), { headers }),
    post: <T>(path: string, body: unknown = {}) => call<T>(at(path), { method: 'POST', json: body, headers }),
    put: <T>(path: string, body: unknown = {}) => call<T>(at(path), { method: 'PUT', json: body, headers }),
    patch: <T>(path: string, body: unknown = {}) => call<T>(at(path), { method: 'PATCH', json: body, headers }),
    delete: <T>(path: string) => call<T>(at(path), { method: 'DELETE', headers }),
    events: (projectId, on) => projectEvents(projectId, (event) => { if (event.type === 'plugin' && event.plugin === id) on(event.data); }),
    request: <T>(path: string, init: RequestInit & { json?: unknown } = {}) => call<T>(at(path), { ...init, headers: { ...headers, ...init.headers } }),
  };
}
