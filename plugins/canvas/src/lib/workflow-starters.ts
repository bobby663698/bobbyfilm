import { shotWorkflow, type Workflow } from './workflow.ts';

interface Starter { id: string; workflow: Workflow; slots: number; about: string }

/** Footage-first projects keep the person's clips and their original sound. Generated shots are opt-in. */
function footage(name: string, labels: string[]): Workflow {
  return {
    name, version: 1,
    nodes: [
      ...labels.map((text, i) => ({ id: 'in' + i, kind: 'input' as const, text, x: i % 2 * 720, y: Math.floor(i / 2) * 440 })),
      { id: 'cut', kind: 'cut', x: 1500, y: 160 },
    ],
    edges: labels.map((_, i) => ({ from: 'in' + i, to: 'cut', order: i })),
  };
}

export function studioStarters(say: (zh: string, en: string) => string): Starter[] {
  const talk = say('奢侈品知识口播', 'Luxury explainer');
  const animation = say('AI 动画', 'Animation');
  const product = say('商品广告', 'Product spot');
  const drama = say('短剧', 'Short drama');
  const vlog = say('英文 Vlog', 'English vlog');
  const montage = say('批量混剪', 'Montage');
  return [
    { id: 'talk', slots: 4, about: say('四段实拍，保留口播原声', 'Four source clips with original audio'),
      workflow: footage(talk, [say('开场提问', 'Question'), say('实物细节', 'Evidence'), say('人物演示', 'Demo'), say('结论', 'Answer')]) },
    { id: 'animation', slots: 0, about: say('三镜动画与独立配音稿', 'Three shots and a voice-over script'),
      workflow: shotWorkflow(animation, [
        say('清晨的纸艺港口，一艘小纸船缓缓离岸。', 'A little paper boat leaves a paper harbor at dawn.'),
        say('贴近船头，一阵风掀起纸质波浪，纸船越过浪尖。', 'Near the bow, a gust lifts the paper waves. The boat crests a wave.'),
        say('俯拍拉远，纸船抵达一座折纸灯塔。', 'Pull back overhead as the paper boat reaches an origami lighthouse.'),
      ], '16:9', false, true) },
    { id: 'product', slots: 1, about: say('一张参考图，三镜竖屏展示', 'One reference photo, three vertical shots'),
      workflow: shotWorkflow(product, [
        say('柔和侧光下，展示参考商品完整轮廓，保持原有形状和颜色。', 'Reveal the entire reference product in soft side light. Match its shape and color.'),
        say('微距沿参考图中可见的纹理移动，保持细节真实。', 'Move slowly along a visible surface detail in macro, matching the original.'),
        say('回到商品全貌，固定画面并在上方留白。', 'Return to a still hero composition with space above the product.'),
      ], '9:16', true, false) },
    { id: 'drama', slots: 1, about: say('共享角色参考图，四镜推进', 'One character reference, four story beats'),
      workflow: shotWorkflow(drama, [
        say('人物在空车站等候，远处灯光从画面左侧移动。', 'A person waits at an empty station. Distant lights pass on the left.'),
        say('近景，人物看向手中沾雨的信封。', 'Close on the same person looking down at a rain-speckled envelope.'),
        say('人物听见脚步声，回头望向站台尽头。', 'Hearing footsteps, the same person turns toward the far end of the platform.'),
        say('中景，人物认出对方，长舒一口气。', 'In a medium shot the same person recognizes someone and exhales.'),
      ], '9:16', true, false) },
    { id: 'vlog', slots: 5, about: say('五段实拍，英文镜头提示', 'Five source clips with English cues'),
      workflow: footage(vlog, ['Opening question', 'Destination', 'Action', 'Discovery', 'Result']) },
    { id: 'montage', slots: 6, about: say('六段可替换素材，可继续追加', 'Six replaceable shots. Extend in the shot list.'),
      workflow: footage(montage, [say('开场', 'Opening'), say('全景', 'Wide'), say('动作', 'Action'), say('特写', 'Detail'), say('反应', 'Reaction'), say('收尾', 'Ending')]) },
  ];
}
