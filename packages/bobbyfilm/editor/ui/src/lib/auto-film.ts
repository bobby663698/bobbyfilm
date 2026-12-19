/** Deterministic "one sentence to film" draft. No model call: it turns a line into a three-scene title card. */

const SCENE_SECONDS = 4;
const SCENES = 3;

export interface AutoFilmClip {
  src: string;
  at: number;
  time: [number, number];
}

export interface AutoFilmPlan {
  name: string;
  title: string;
  lines: string[];
  page: { name: string; html: string };
  clip: AutoFilmClip;
  seconds: number;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]!);
}

/** The first sentence names the draft; an empty line falls back. */
export function autoFilmTitle(prompt: string, fallback: string): string {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  return (clean.split(/[。！？!?；;\n]/)[0] ?? '').trim().slice(0, 60) || fallback;
}

/** Sentences after the first become the three cards; short drafts use the caller's fallback lines. */
export function autoFilmLines(prompt: string, fallback: readonly string[]): string[] {
  const parts = prompt.trim().split(/[。！？!?；;\n]+/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter((line) => line.length > 1);
  const lines = parts.slice(1).map((line) => line.slice(0, 120));
  while (lines.length < SCENES) lines.push((fallback[lines.length] ?? '').slice(0, 120));
  return lines.slice(0, SCENES);
}

const card = (title: string, lines: string[], index: number) => `
  <section class="scene" data-scene="${index}">
    <div class="card">
      <div class="eyebrow">${index === 0 ? 'BOBBYFILM · AUTO FILM' : index === SCENES - 1 ? 'THANKS FOR WATCHING' : `PART 0${index + 1}`}</div>
      <h1>${escapeHtml(title)}</h1>
      <ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
    </div>
  </section>`;

/** A single page whose `frame(t)` switches scenes, so the draft is one page clip with no external media. */
export function autoFilmPage(title: string, lines: string[]): string {
  const scenes = [
    card(title, [], 0),
    card(title, lines.slice(0, 2), 1),
    card(lines[2] || title, [], 2),
  ].join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #080d1c; color: #fff; font-family: "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif; }
  body::before { content: ""; position: fixed; inset: 0; background: radial-gradient(circle at 20% 15%, #3157ff55, transparent 42%), radial-gradient(circle at 84% 82%, #ff4d9a33, transparent 45%); }
  .scene { position: fixed; inset: 0; display: grid; place-items: center; opacity: 0; }
  .card { width: 78%; padding: 90px 96px; box-sizing: border-box; border: 1px solid #ffffff22; border-radius: 36px; background: #ffffff0d; box-shadow: 0 40px 160px #0008; }
  .eyebrow { font-size: 26px; letter-spacing: .22em; color: #8fb2ff; }
  h1 { margin: 34px 0 0; font-size: 104px; line-height: 1.16; letter-spacing: -.02em; }
  ul { margin: 44px 0 0; padding: 0; list-style: none; }
  li { margin: 22px 0; padding-left: 44px; position: relative; font-size: 48px; line-height: 1.35; color: #dfe8ff; }
  li::before { content: ""; position: absolute; left: 0; top: .62em; width: 18px; height: 18px; border-radius: 50%; background: #ff6b9f; }
</style>
</head>
<body>
${scenes}
<script>
  const scenes = [...document.querySelectorAll('.scene')];
  window.film = {
    duration: ${SCENE_SECONDS * SCENES},
    width: 1920,
    height: 1080,
    frame(t) {
      const i = Math.max(0, Math.min(${SCENES - 1}, Math.floor(t / ${SCENE_SECONDS})));
      const p = Math.max(0, Math.min(1, (t - i * ${SCENE_SECONDS}) / ${SCENE_SECONDS}));
      scenes.forEach((scene, n) => {
        const on = n === i;
        scene.style.opacity = on ? '1' : '0';
        scene.style.transform = on ? 'scale(' + (1 + p * 0.015) + ')' : 'scale(1)';
      });
    },
  };
</script>
</body>
</html>
`;
}

export function buildAutoFilm(prompt: string, fallback: readonly string[]): AutoFilmPlan {
  const title = autoFilmTitle(prompt, fallback[0] ?? '一句话短片');
  const lines = autoFilmLines(prompt, fallback.slice(1));
  const seconds = SCENE_SECONDS * SCENES;
  return {
    name: title,
    title,
    lines,
    page: { name: 'auto-film', html: autoFilmPage(title, lines) },
    clip: { src: 'transitions/auto-film.html', at: 0, time: [0, seconds] },
    seconds,
  };
}
