/**
 * What this release brings, said to the person after an update, in every language Editor speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the release pull request), in place of the release before's: the
 * changesets say everything that changed, for the changelog; these say every change a person would notice, in their
 * words, one line each (at most 24). A version without them fails the tests (whats-new.test.ts), so that pull request
 * cannot be merged until they are written.
 *
 * After an update they appear once (Editor's prefs keep `seenVersion`). A new install shows none: there is nothing it
 * was updated from.
 */
import type { Language } from '@/i18n';

export type NoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote { kind: NoteKind; text: string }
export interface ReleaseNotes { version: string; date: string; notes: Record<Language, ReleaseNote[]> }

export const RELEASE: ReleaseNotes = {
  "version": "1.9.4",
  "date": "2026-12-22",
  "notes": {
    "en": [
      { "kind": "new", "text": "A batch review center: every exported version, its issues, what needs fixing and what is confirmed, in one table." },
      { "kind": "new", "text": "Open a row in the review center to watch and listen continuously, jump back to the timeline, and keep old reports only for comparison." },
      { "kind": "new", "text": "In captions, batch-rename a word across every line — timestamps and word styling stay intact, and numbers can be protected." },
      { "kind": "new", "text": "Check captions for money, percent and number problems, and pick ready-made Focus on picture / Review with timeline layouts." },
      { "kind": "improved", "text": "Batch rename now previews every line before writing, and number checks no longer flag normal spaces, years or model numbers." },
      { "kind": "improved", "text": "The capabilities panel now has a labelled button in the player bar and all 78 features are named and explained in all five languages." }
    ],
    "zh-CN": [
      { "kind": "new", "text": "新增批量审片中心：一张表看全所有导出版本的问题、待改和确认进度，不用逐个打开。" },
      { "kind": "new", "text": "审片中心点一行就能连续看听、回到时间线；重导出后的旧报告只作对照，不继承人工结论。" },
      { "kind": "new", "text": "字幕新增批量改词：一次改掉所有行里的错商品名，时间戳和单词样式不动，可保护金额/数字行。" },
      { "kind": "new", "text": "字幕新增数字完整性检查；布局菜单新增「专注画面」「审片对照」两个现成岗位布局，可随时拖回自己的样子。" },
      { "kind": "improved", "text": "字幕批量改词改为先看逐行前后对照、确认后再写入；数字检查不再误报「¥ 1,299」「30 %」和「2026年/2026款」。" },
      { "kind": "improved", "text": "功能面板在播放器条有了带文字的入口，78 项功能的名称和说明全部支持五种语言。" }
    ],
    "ja": [
      { "kind": "new", "text": "一括審査センター：すべての書き出し版の問題・修正待ち・確認状況を一枚の表で。" },
      { "kind": "new", "text": "行を開くと連続再生・タイムライン復帰ができ、再書き出し後の旧レポートは対照専用になります。" },
      { "kind": "new", "text": "字幕の一括置換：全行の誤った商品名を一度に修正。タイムスタンプと単語スタイルは保持され、数字行は保護できます。" },
      { "kind": "new", "text": "字幕の数字チェックと、「映像に集中」「審査（タイムライン付き）」のレイアウトプリセットを追加。" },
      { "kind": "improved", "text": "一括置換は書き込む前に変更前後の行を確認でき、数字チェックは「¥ 1,299」「30 %」「2026年」などを誤検知しなくなりました。" },
      { "kind": "improved", "text": "機能パネルに文字付きの入口を追加し、78 件の機能名と説明を 5 言語すべてで表示します。" }
    ],
    "ko": [
      { "kind": "new", "text": "일괄 검수 센터: 모든 내보내기 버전의 문제·수정 대기·확인 상태를 한 표에서 확인하세요." },
      { "kind": "new", "text": "행을 열어 연속 재생과 타임라인 복귀를 할 수 있고, 다시 내보낸 뒤의 옛 보고서는 비교용으로만 남습니다." },
      { "kind": "new", "text": "자막 일괄 변경: 모든 줄의 잘못된 상품명을 한 번에 수정합니다. 타임스탬프와 단어 스타일은 유지되고 숫자 줄은 보호할 수 있습니다." },
      { "kind": "new", "text": "자막 숫자 검사와 「화면 집중」「타임라인 검수」 레이아웃 프리셋을 추가했습니다." },
      { "kind": "improved", "text": "일괄 변경은 저장 전에 줄별 변경 전후를 미리 보여주며, 숫자 검사가 「¥ 1,299」「30 %」「2026년」을 오탐하지 않습니다." },
      { "kind": "improved", "text": "기능 패널에 글자가 있는 입구를 추가하고 78개 기능의 이름과 설명을 5개 언어 모두로 제공합니다." }
    ],
    "es": [
      { "kind": "new", "text": "Centro de revisión: todas las versiones exportadas, sus problemas, pendientes y confirmaciones en una tabla." },
      { "kind": "new", "text": "Abra una fila para ver y escuchar en continuo, volver a la línea de tiempo; los informes antiguos sirven solo de comparación." },
      { "kind": "new", "text": "Renombrar en lote: corrija un nombre de producto en todos los subtítulos a la vez, sin tocar marcas de tiempo ni estilos, protegiendo los números." },
      { "kind": "new", "text": "Revisión de números en subtítulos y diseños listos «Centrarse en la imagen» y «Revisar con línea de tiempo»." },
      { "kind": "improved", "text": "El reemplazo en lote muestra ahora cada línea antes y después de escribir, y la revisión numérica ya no marca «¥ 1,299», «30 %» ni «2026» como errores." },
      { "kind": "improved", "text": "El panel de funciones tiene ahora un botón con texto y las 78 funciones están nombradas y explicadas en los cinco idiomas." }
    ]
  }
};

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const at = v.indexOf('-');
    return { parts: (at < 0 ? v : v.slice(0, at)).split('.').map((n) => Number(n) || 0), pre: at < 0 ? '' : v.slice(at + 1) };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

/** This release's notes when `version` is this release, else null. */
export function releaseNotes(version: string, release: ReleaseNotes = RELEASE): ReleaseNotes | null {
  return compareVersions(release.version, version) === 0 ? release : null;
}

/** Said on the window to show this release's notes again (Settings → About, Developer's preview). */
export const WHATS_NEW_EVENT = 'bobbyfilm:whats-new';
export function showWhatsNew(): void {
  window.dispatchEvent(new CustomEvent(WHATS_NEW_EVENT));
}
