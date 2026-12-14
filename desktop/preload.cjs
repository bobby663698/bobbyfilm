const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('bobbyfilm', {
  openProject: () => call('project:open'),
  loadProject: (dir) => call('project:load', dir),
  saveProject: (dir, project) => call('project:save', dir, project),
  readShot: (dir, id) => call('project:readShot', dir, id),
  writeShot: (dir, id, html) => call('project:writeShot', dir, id, html),
  shotBase: (dir, id) => call('project:shotBase', dir, id),
  exportFrames: (dir, project) => call('project:export', dir, project),
  snapshot: (dir) => call('project:snapshot', dir),
  restore: (dir, snap) => call('project:restore', dir, snap),
  listTemplates: () => call('templates:list'),
  listProjects: () => call('project:list'),
  createProject: (templateId, title) => call('project:create', templateId, title),
  listAssets: (dir) => call('assets:list', dir),
  importAssets: (dir) => call('assets:import', dir),
  readModels: () => call('models:read'),
  writeModels: (data) => call('models:write', data),
  reveal: (p) => call('app:reveal', p),
  onExportProgress: (fn) => {
    const listener = (_e, data) => fn(data);
    ipcRenderer.on('export:progress', listener);
    return () => ipcRenderer.removeListener('export:progress', listener);
  },
});
