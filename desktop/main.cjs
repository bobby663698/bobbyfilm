const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const UI = path.join(__dirname, 'ui', 'index.html');
const DEMO = path.join(__dirname, 'demo-project');
const FPS_FALLBACK = 30;

const SIZES = {
  '480p': [854, 480],
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '4k': [3840, 2160],
};

function inside(dir, target) {
  const base = path.resolve(dir);
  const p = path.resolve(target);
  return p === base || p.startsWith(base + path.sep);
}

function readProject(dir) {
  const file = path.join(dir, 'project.bobby.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const shotsDir = path.join(dir, 'shots');
  const ids = fs.existsSync(shotsDir)
    ? fs.readdirSync(shotsDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && fs.existsSync(path.join(shotsDir, d.name, 'index.html')))
        .map(d => d.name)
    : [];
  return {
    version: 1, title: path.basename(dir), fps: FPS_FALLBACK,
    resolution: '1080p', aspect: '16:9',
    duration_seconds: ids.length * 5,
    shots: ids.map((id, i) => ({ id, in: i * 5, out: (i + 1) * 5, track: 'video-1' })),
  };
}

function listShots(dir) {
  const shotsDir = path.join(dir, 'shots');
  if (!fs.existsSync(shotsDir)) return [];
  return fs.readdirSync(shotsDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(shotsDir, d.name, 'index.html')))
    .map(d => d.name);
}

function createWindow() {
  const win = new BrowserWindow({
    title: 'bobbyfilm',
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#0E1116',
    icon: path.join(__dirname, 'ui', 'icons', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(UI);
  return win;
}

function registerIpc() {
  const TEMPLATES = path.join(__dirname, 'templates');
  const PROJECTS = path.join(app.getPath('userData'), 'projects');
  const MODELS = path.join(__dirname, 'models.json');
  fs.mkdirSync(PROJECTS, { recursive: true });

  ipcMain.handle('templates:list', () => {
    if (!fs.existsSync(TEMPLATES)) return [];
    return fs.readdirSync(TEMPLATES, { withFileTypes: true })
      .filter(d => d.isDirectory() && fs.existsSync(path.join(TEMPLATES, d.name, 'meta.json')))
      .map(d => {
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(path.join(TEMPLATES, d.name, 'meta.json'), 'utf8')); } catch {}
        return { id: d.name, name: meta.name || d.name, aspect: meta.aspect || '16:9',
                 fps: meta.fps || 30, duration: meta.duration_seconds || 15 };
      });
  });

  ipcMain.handle('project:list', () => fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(PROJECTS, d.name, 'project.bobby.json')))
    .map(d => {
      const dir = path.join(PROJECTS, d.name);
      return { dir, project: readProject(dir) };
    }));

  ipcMain.handle('project:create', (_e, templateId, title) => {
    const base = path.resolve(TEMPLATES, String(templateId || ''));
    if (!inside(TEMPLATES, base) || !fs.existsSync(base)) return null;
    const safe = String(title || '未命名项目').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    let dir = path.join(PROJECTS, safe);
    let n = 1;
    while (fs.existsSync(dir)) dir = path.join(PROJECTS, `${safe}-${n++}`);
    fs.cpSync(base, dir, { recursive: true });
    const project = readProject(dir);
    project.title = path.basename(dir);
    fs.writeFileSync(path.join(dir, 'project.bobby.json'), JSON.stringify(project, null, 2) + '\n', 'utf8');
    return dir;
  });

  ipcMain.handle('project:writeShot', (_e, dir, id, html) => {
    const shotDir = path.join(dir, 'shots', String(id || ''));
    if (!inside(dir, shotDir)) return false;
    fs.mkdirSync(shotDir, { recursive: true });
    fs.writeFileSync(path.join(shotDir, 'index.html'), String(html), 'utf8');
    return true;
  });

  ipcMain.handle('project:snapshot', (_e, dir) => {
    const project = readProject(dir);
    const shots = {};
    const shotsDir = path.join(dir, 'shots');
    if (fs.existsSync(shotsDir)) {
      for (const d of fs.readdirSync(shotsDir, { withFileTypes: true })) {
        const file = path.join(shotsDir, d.name, 'index.html');
        if (d.isDirectory() && fs.existsSync(file)) shots[d.name] = fs.readFileSync(file, 'utf8');
      }
    }
    return JSON.stringify({ project, shots });
  });

  ipcMain.handle('project:restore', (_e, dir, snap) => {
    let data;
    try { data = JSON.parse(snap); } catch { return false; }
    const file = path.join(dir, 'project.bobby.json');
    if (!inside(dir, file)) return false;
    fs.writeFileSync(file, JSON.stringify(data.project, null, 2) + '\n', 'utf8');
    const shotsDir = path.join(dir, 'shots');
    for (const [id, html] of Object.entries(data.shots ?? {})) {
      const target = path.join(shotsDir, String(id), 'index.html');
      if (!inside(dir, target)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(html), 'utf8');
    }
    if (fs.existsSync(shotsDir)) {
      for (const d of fs.readdirSync(shotsDir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name in (data.shots ?? {})) continue;
        fs.rmSync(path.join(shotsDir, d.name), { recursive: true, force: true });
      }
    }
    return true;
  });

  ipcMain.handle('assets:list', (_e, dir) => {
    const p = path.join(dir, 'assets');
    if (!fs.existsSync(p)) return [];
    return fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isFile()).map(d => d.name);
  });

  ipcMain.handle('assets:import', async (_e, dir) => {
    const r = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], title: '导入素材',
      filters: [{ name: '素材', extensions: ['png','jpg','jpeg','webp','gif','mp4','mov','webm','mp3','wav','m4a','svg'] }] });
    if (r.canceled || !r.filePaths.length) return [];
    const dest = path.join(dir, 'assets');
    fs.mkdirSync(dest, { recursive: true });
    const added = [];
    for (const f of r.filePaths) {
      const name = path.basename(f);
      fs.copyFileSync(f, path.join(dest, name));
      added.push(name);
    }
    return added;
  });

  ipcMain.handle('models:read', () => {
    try { return JSON.parse(fs.readFileSync(MODELS, 'utf8')); } catch { return {}; }
  });
  ipcMain.handle('models:write', (_e, data) => {
    fs.writeFileSync(MODELS, JSON.stringify(data, null, 2) + '\n', 'utf8');
    return true;
  });
  ipcMain.handle('app:reveal', (_e, p) => { if (typeof p === 'string' && p) shell.showItemInFolder(p); });

  ipcMain.handle('project:open', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'], title: '打开 bobbyfilm 项目文件夹' });
    if (r.canceled || !r.filePaths[0]) return null;
    return r.filePaths[0];
  });

  ipcMain.handle('project:load', (_e, requested) => {
    const dir = requested && fs.existsSync(requested) ? requested : DEMO;
    return { dir, project: readProject(dir), shots: listShots(dir) };
  });

  ipcMain.handle('project:save', (_e, dir, project) => {
    const file = path.join(dir, 'project.bobby.json');
    if (!inside(dir, file)) return false;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(project, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
    return true;
  });

  ipcMain.handle('project:readShot', (_e, dir, id) => {
    const file = path.join(dir, 'shots', id, 'index.html');
    if (!inside(dir, file) || !fs.existsSync(file)) return null;
    return fs.readFileSync(file, 'utf8');
  });

  ipcMain.handle('project:shotBase', (_e, dir, id) => {
    const d = path.join(dir, 'shots', id);
    return 'file:///' + d.replace(/\\/g, '/') + '/';
  });

  ipcMain.handle('project:export', async (event, dir, project) => {
    const fps = Number(project.fps) || FPS_FALLBACK;
    const [w0, h0] = SIZES[project.resolution] || SIZES['1080p'];
    const [w, h] = project.aspect === '9:16' ? [h0, w0] : [w0, h0];
    const total = Math.round(Number(project.duration_seconds || 0) * fps) || fps * 5;
    const outDir = path.join(dir, 'out');
    const framesDir = path.join(outDir, 'frames');
    fs.mkdirSync(framesDir, { recursive: true });

    const win = new BrowserWindow({
      show: false, width: w, height: h,
      webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true,
                        backgroundThrottling: false },
    });
    const shots = [...(project.shots || [])].sort((a, b) => a.in - b.in);
    let loaded = null;
    let written = 0;
    try {
      for (let f = 0; f < total; f++) {
        const seconds = f / fps;
        const clip = shots.find(s => seconds >= s.in && seconds < s.out) || shots[shots.length - 1];
        if (!clip) break;
        if (loaded !== clip.id) {
          const file = path.join(dir, 'shots', clip.id, 'index.html');
          if (!inside(dir, file) || !fs.existsSync(file)) break;
          await win.loadFile(file);
          loaded = clip.id;
        }
        await win.webContents.executeJavaScript(
          `if (typeof window.draw === 'function') window.draw(${(seconds - clip.in).toFixed(6)}); true;`,
        );
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(framesDir, `f_${String(f).padStart(6, '0')}.png`), image.toPNG());
        written++;
        if (f % 30 === 0 || f === total - 1) {
          event.sender.send('export:progress', { percent: Math.round(((f + 1) / total) * 100), frame: f + 1, total });
        }
      }
    } finally {
      win.destroy();
    }

    let mp4 = null;
    const out = path.join(outDir, `${String(project.title || 'film').replace(/[\\/:*?"<>|]/g, '_')}.mp4`);
    const ff = spawn('ffmpeg', ['-y', '-framerate', String(fps),
      '-i', path.join(framesDir, 'f_%06d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out],
      { windowsHide: true, stdio: 'ignore' });
    try {
      await new Promise((resolve, reject) => { ff.on('error', reject); ff.on('close', resolve); });
      if (fs.existsSync(out)) mp4 = out;
    } catch { /* 帧序列已产出 */ }
    return { frames: written, framesDir, mp4 };
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
