/**
 * 人话能力目录。78 个底层判定能力的技术名（如 audio.ducking）只留在"高级"区；
 * 这里给每个能力一个中文标题、一句人话说明、一个可直接运行的示例输入。
 * 目的：用户不需要懂函数名、不需要填 JSON，点开就能看懂"这能帮我做什么"，点一下就能看到结果。
 * 本目录不含模型、不含网络、不含写入；它只描述能力，真正计算仍走 capability-bridge 的白名单路由。
 */

export interface CapabilityMeta {
  /** 技术名，仅高级区显示 */
  name: string;
  /** 人话分类（中文，作为兜底） */
  group: string;
  /** 分类的 i18n 键 */
  groupKey: string;
  /** 条目的 i18n 键（把技术名里的点换成下划线，避免点分路径冲突） */
  key: string;
  /** 中文标题（人话，作为兜底） */
  title: string;
  /** 一句话说明（人话，作为兜底） */
  desc: string;
  /** 一键运行的示例输入 */
  sample: unknown;
}

const GROUP_KEYS: Record<string, string> = {
  '剪辑': 'edit', '动画': 'anim', '调色': 'color', '效果': 'effect', '蒙版': 'mask',
  '跟踪': 'track', '音频': 'audio', '字幕': 'caption', '模板': 'template', '多机位': 'multicam',
  '界面': 'ui', '素材': 'library', '性能': 'perf', '工具': 'tool', '版本': 'version',
  '验收': 'regression', '辅助': 'assist', '社区': 'community',
};

const M = (name: string, group: string, title: string, desc: string, sample: unknown): CapabilityMeta =>
  ({ name, group, groupKey: GROUP_KEYS[group] ?? group, key: name.replace('.', '_'), title, desc, sample });

/** 78 项，与 capability-bridge 的 TABLE 一一对应。顺序按人话分组排。 */
export const CAPABILITY_CATALOG: CapabilityMeta[] = [
  // 画面修剪与剪辑
  M('edit.trimMove', '剪辑', '修剪片段', '把片段的两头或两个片段一起挪动；锁住的片段不会被误改。', { mode: 'roll', clips: [{ id: 'a', at: 0, srcIn: 0, srcOut: 5, mediaIn: 0, mediaOut: 10 }], index: 0, delta: 1 }),
  M('edit.jlCut', '剪辑', 'J/L 分离剪切', '让画面和声音在不同点断开，做 J 切、L 切。', { kind: 'J', videoCutMs: 1000, audioCutMs: 1200 }),
  M('edit.transition', '剪辑', '转场边界', '算转场能放多大，不会挤出左右片段的空间。', { align: 'center', requested: 500, leftRoom: 1000, rightRoom: 1000 }),
  M('edit.speedCurve', '剪辑', '变速曲线', '在指定时间点读出变速曲线的值，可带定格与变调。', { points: [{ t: 0, speed: 1 }, { t: 1, speed: 2 }], t: 0.5 }),
  M('edit.nested', '剪辑', '嵌套片段', '检查子片段改动后，父片段是否要跟着更新。', { parent: 'a', child: 'b', refs: {} }),
  M('edit.planTrim', '剪辑', '修剪计划', '在指定位置插入、覆盖或波纹修剪，先看计划再动手。', { doc: {}, at: 0, kind: 'insert' }),
  M('edit.takeGroups', '剪辑', '镜头组', '把同一段拍的几条素材归成一组，按规则选一条。', { takes: [{ id: 'a', source: '/a' }] }),
  M('edit.cutByTranscript', '剪辑', '按文稿剪', '按文稿里保留的词，算出哪些片段要留下。', { transcript: [{ id: 'w', text: '你好', time: [0, 1] }], keep: ['w'] }),
  M('edit.proxyGate', '剪辑', '代理门槛', '判断该用原片还是代理文件预览/导出，避免卡住。', { original: '/a', originalExists: true, proxy: '/p', purpose: 'preview' }),
  M('edit.visibleFrames', '剪辑', '可见帧', '算出播放头这一刻真正显示的画面帧。', { playheadMs: 0, frames: [{ atMs: 0, id: 'a' }] }),
  M('edit.cacheKey', '剪辑', '缓存键', '给一段画面生成缓存指纹，避免重复渲染。', { digest: 'd', from: 0, to: 1, w: 1920, h: 1080, algo: 'sha' }),

  // 动画与关键帧
  M('anim.keyframes', '动画', '关键帧批处理', '批量复制、移动、缩放、吸附关键帧。', { keys: [{ t: 0, prop: 'opacity', value: 0 }, { t: 1, prop: 'opacity', value: 1 }], op: 'copy', at: 2 }),
  M('anim.curve', '动画', '曲线采样', '读一条缓动曲线在任意时间的值。', { from: 0, to: 1, t: 0.5 }),
  M('anim.spatialPath', '动画', '空间路径', '让物体沿直线或曲线移动，可锁定轴向。', { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], mode: 'line' }),
  M('anim.easingPreset', '动画', '缓动预设', '套用淡入、循环、淡出等预设，不必手调曲线。', { preset: 'in', clipMs: 1000, presetMs: 1000 }),
  M('anim.parenting', '动画', '父子绑定', '把子物体绑到父物体，父动子跟着动。', { parent: null, child: 'a', refs: {} }),
  M('anim.motionBlur', '动画', '运动模糊', '按快门角度算运动模糊是否够干净。', { moving: true, shutter: 0.5, samples: 2 }),

  // 画面与调色
  M('color.adjust', '调色', '画面调色', '对某一帧的亮度、对比等参数做调整判定。', { frame: 0, adjust: { brightness: 0.1 } }),
  M('color.scopes', '调色', '示波器', '读画面的波形/矢量数据，支持节流。', { samples: [{ r: 1, g: 0, b: 0 }], observe: 'source' }),
  M('color.local', '调色', '局部调色', '只改画面里某个颜色范围，保护肤色。', { sample: { h: 0, s: 0, l: 0 }, target: { h: [0, 1], s: [0, 1], l: [0, 1] } }),
  M('color.match', '调色', '镜头匹配', '把多个镜头的亮度对齐到目标值。', { shots: [{ id: 'a', luma: 0.5 }], targetLuma: 0.5 }),
  M('color.consistency', '调色', '色彩一致', '检查多条轨道颜色是否一致，找出偏色的那条。', { paths: [{ name: 'a', value: 0.5 }], tolerance: 0.1 }),
  M('effect.frameInterp', '效果', '补帧', '帧不够时判断该复制、混合还是插值补齐。', { mode: 'interp' }),
  M('effect.adjustLayer', '效果', '调整图层', '在一段范围上叠加调整层，不破坏原素材。', { range: { from: 0, to: 100 }, tracks: [] }),
  M('mask.path', '蒙版', '蒙版路径', '画一条蒙版路径，可加羽化、扩张、反向。', { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }),
  M('mask.animation', '蒙版', '蒙版动画', '按帧给蒙版加/减形状或移动控制点。', { frames: [], op: 'add', frameIndex: 0 }),
  M('mask.chromaKey', '蒙版', '绿幕抠像', '判色度键与编码是否支持透明通道。', { mode: 'key', targetCodec: 'h264', alphaCodecs: [] }),
  M('mask.perspective', '蒙版', '透视校正', '用四个角点把画面拉正。', { corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }),
  M('track.correction', '跟踪', '跟踪修正', '修正丢失的跟踪点，可自动补全。', { anchors: [{ t: 0, x: 0, y: 0 }] }),
  M('track.composite', '跟踪', '合成顺序', '判断透明、多轨、嵌套下的合成顺序。', { path: '', transparent: true, multiTrack: false, nested: false, ratios: [] }),

  // 音频
  M('audio.chain', '音频', '音频链', '串接多个音频处理，可整体旁路。', { level: 0, stages: {} }),
  M('audio.eq', '音频', '均衡器', '切高低频、调某一段频率和增益。', { level: 0 }),
  M('audio.dynamics', '音频', '动态处理', '压缩/限幅，带阈值、比率和真实峰值检查。', { level: 0, threshold: -20, ratio: 3 }),
  M('audio.ducking', '音频', '音乐闪避', '有人说话时自动压低背景音乐，没人说话时恢复原音量。', { speechSpans: [{ from: 1, to: 3 }], musicLevel: -12 }),
  M('audio.bus', '音频', '音频总线', '把多条音轨并到总线，算干湿比和尾音处理。', { buses: [], dryWet: 1, tail: 'keep', starts: [] }),
  M('audio.rework', '音频', '音频返修', '只改音频时，判断是否需要重渲染画面。', { change: 'audio', audioDigest: 'a', videoDigest: 'b' }),

  // 字幕
  M('caption.highlight', '字幕', '逐字高亮', '把当前读到的那个词高亮。', { words: [{ id: 'w1', text: '你', at: 0, end: 0.5 }], targetId: 'w1', style: {} }),
  M('caption.safeArea', '字幕', '字幕安全区', '检查字幕有没有超出画面安全区。', { frame: { w: 1920, h: 1080 }, ratio: '16:9', safe: { x: 0, y: 0, w: 1920, h: 1080 }, textBoxes: [] }),
  M('caption.sources', '字幕', '字幕来源', '读取 VTT 字幕并应用纠正与复制规则。', 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n你好'),
  M('caption.estimatedTiming', '字幕', '估算时间', '按文字估算一句话的起止时间。', { text: '你好', start: 0, end: 1 }),
  M('caption.wordsSurviveRetiming', '字幕', '变速后字幕', '检查变速后哪些词还在画面上。', 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n你好'),

  // 模板与多机位
  M('template.product', '模板', '商品模板', '把商品信息填进模板，检查字数和画幅。', { template: '', slots: {}, controls: {} }),
  M('template.brand', '模板', '品牌模板', '按品牌规范检查每条素材的必填项。', { rows: [{ id: 'a', slots: {} }], required: [] }),
  M('multicam.sync', '多机位', '多机位同步', '按时间码、标记或波形对齐多台相机。', { cams: [{ id: 'a', hasAudio: true, sync: { kind: 'timecode', valid: true, offsetMs: 0 } }], hostAudio: 'a', switches: 0 }),
  M('multicam.export', '多机位', '多机位导出', '判断嵌套、变速、效果下的多机位能否直接导出。', { hasNested: false, hasSpeed: false, effects: [] }),

  // 界面与工作区
  M('ui.workspace', '界面', '界面布局', '算单屏/双屏、主副屏的布局与缩放。', { layout: 'split', screens: 2, main: { w: 1920, h: 1080 }, second: { w: 1080, h: 1920 }, zoom: 1 }),
  M('ui.plugins', '界面', '插件管理', '安装、启用、停用、回滚插件。', { installed: [{ id: 'cut', kind: 'plugin', version: '1.0', compatible: true, enabled: true }] }),
  M('ui.polish', '界面', '界面细节', '检查多语文案、Esc 关闭、焦点、任务进度与取消重试。', { strings: {}, locales: ['zh-CN'], dialog: { escDismiss: true, focusTrapped: true } }),
  M('ui.workspaceCreate', '界面', '创建工作区', '按项目列表建一个工作区。', { projects: ['a'], active: 'a' }),
  M('ui.workspaceSwitch', '界面', '切换项目', '在工作区里切到另一个项目。', { ws: { projects: ['a', 'b'], active: 'a', views: {}, order: ['a', 'b'] }, project: 'b' }),
  M('ui.workspaceSave', '界面', '保存视图', '保存某个项目当前的界面状态。', { ws: { projects: ['a'], active: 'a' }, project: 'a', view: { zoom: 1 } }),
  M('ui.workspaceClose', '界面', '关闭项目', '关闭工作区里的一个项目，不影响其他项目。', { ws: { projects: ['a', 'b'], active: 'a', views: {}, order: ['a', 'b'] }, project: 'b' }),
  M('ui.batchEdit', '界面', '批量编辑', '对多个片段批量改同一个参数，跳过锁住的。', { clips: [{ id: 'a', values: { volume: 0 } }], fields: ['volume'], mode: 'absolute', value: 0.5 }),
  M('ui.taskList', '界面', '任务列表', '汇总后台任务的状态。', [{ id: 'a', status: 'done' }]),

  // 素材与性能
  M('library.collections', '素材', '素材合集', '按标签、类型筛选素材，可移出一项。', { items: [{ id: 'a', path: '/a', project: 'p', tags: ['x'] }] }),
  M('library.migrate', '素材', '项目迁移', '迁移项目依赖，检查重名与磁盘空间。', { deps: [{ path: '/a', size: 100, digest: 'x', distributable: true, exists: true }], targetFree: 1000 }),
  M('perf.hwPath', '性能', '硬件解码路径', '分别看解码、合成、编码走硬件还是软件，坏文件不算驱动问题。', { decode: true, compose: true, encode: true }),
  M('perf.resources', '性能', '资源预算', '检查长时间运行是否泄漏解码器、缓存、监听器。', { samples: [10, 11, 12], budgets: { decoder: 2 } }),
  M('perf.exportResume', '性能', '导出续跑', '判断导出能否复用缓存，低空间时从断点续跑。', { job: { sourceDigest: 'a', visual: 1, audio: 1, captions: 1, range: [0, 1], output: 'x' }, cache: { sourceDigest: 'a', visual: 1, audio: 1, captions: 1, range: [0, 1], output: 'x', lastUnit: 5 } }),
  M('preview.cache', '性能', '预览缓存', '判断改动后哪些预览还能复用。', { cached: [], change: { from: 0, to: 100 } }),
  M('preview.contention', '性能', '预览争用', '检查预览、导出、后台任务争用时手动操作是否还跟手。', { loads: { play: 1, export: 1, background: 1 }, manualResponsiveMs: 16, diagnostic: { text: 'ok' } }),
  M('tool.action', '工具', '工具动作', '执行一个带参数的工具动作，锁住时拒绝。', { action: '', params: {} }),
  M('tool.capabilities', '工具', '能力核查', '核对功能是否有动作、输入是否合法。', { entries: [] }),

  // 版本与验收
  M('version.named', '版本', '命名快照', '给当前版本起个名字，方便以后找回来。', { version: 'v1', text: '示例文字' }),
  M('version.restoreAsNew', '版本', '另存为新版本', '把旧版本另存成新版本，不覆盖当前。', { current: 'v1', target: 'v2', currentText: 'a', targetText: 'b' }),
  M('version.previewCopy', '版本', '版本预览副本', '检查空间够不够存预览副本，何时该清理。', { projectBytes: 100, freeBytes: 1000, existingCopies: 0 }),
  M('version.lastComplete', '版本', '最后完整版本', '从版本列表里找出最后一个完整版本。', [{ version: 'v1', at: 0, complete: true }]),
  M('regression.daily', '验收', '每日验收', '跑一遍日常流程，确认输出是真实文件而非截图。', { steps: [], perfMs: 0, errorLocated: false }),
  M('regression.mixed', '验收', '混合效果验收', '核对预览与导出是否一致，已知差异要有说明。', { cases: [] }),
  M('regression.complex', '验收', '复杂功能验收', '核对复杂功能展开、磁盘恢复、单次返修等。', { features: [], hasExpandedCopy: false, diskRecovered: false, singleRework: false, t5: true, t6: true }),

  // 智能辅助
  M('assist.draft', '辅助', '生成草稿', '根据镜头生成剪辑草稿。', { projectId: 'p', baseRev: 'r1', doc: {}, shots: [], fps: 30 }),
  M('assist.applyShots', '辅助', '应用镜头', '把选中的镜头应用到草稿。', { draft: { doc: { shots: [] }, shots: [{ shotId: 's1', filmMs: [0, 1000], candidate: { src: '/a', sourceMs: [0, 1000] }, locked: false }] }, shotIds: ['s1'] }),
  M('assist.rework', '辅助', '局部返修', '只改指定区间和字段，其他画面保持不动。', { version: '', filmMs: [0, 1000], allow: [], change: { clip: 'c', field: 'volume', value: 0.5 } }),
  M('assist.reviewBatch', '辅助', '批量审片', '批量审核候选镜头，按批准列表给出结论。', { candidates: [], approvedIds: [], context: { preset: '', destination: '' } }),
  M('assist.frontMatter', '辅助', '技能说明', '解析技能说明的头部信息。', '# 示例\n\n说明文字'),
  M('assist.installedSkills', '辅助', '已装技能', '列出本机已安装的技能。', '/skills'),
  M('assist.scope', '辅助', '能力范围', '判断某个项目能用哪些技能与动作。', { projectId: 'p', skillsDir: '/skills' }),
  M('assist.refine', '辅助', 'AI 批量批改', '当前片段、单条、选中多条或整批：明确数量与范围，预览、确认、失败重试、撤销，保护锁定轨与已确认版本。', { doc: { tracks: [{ clips: [{ id: 'a', src: 'assets/0612.mp4', at: 0, time: [0, 4] }] }] }, scope: 'selected', clipIds: ['a'] }),
  M('community.status', '社区', '社区状态', '判断社区功能在线、离线或有界面时的状态。', { response: { status: 'ok' } }),
];

/** 按技术名取元数据。 */
export function metaOf(name: string): CapabilityMeta | undefined {
  return CAPABILITY_CATALOG.find((m) => m.name === name);
}

/** 按人话分组，保持目录顺序。 */
export function groupCatalog(): Array<{ group: string; groupKey: string; items: CapabilityMeta[] }> {
  const map = new Map<string, CapabilityMeta[]>();
  for (const m of CAPABILITY_CATALOG) {
    if (!map.has(m.group)) map.set(m.group, []);
    map.get(m.group)!.push(m);
  }
  return [...map].map(([group, items]) => ({ group, groupKey: items[0]?.groupKey ?? group, items }));
}

/** 把示例输入变成可编辑的 JSON 文本。 */
export function sampleText(m: CapabilityMeta): string {
  return typeof m.sample === 'string' ? m.sample : JSON.stringify(m.sample, null, 2);
}
