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
  "version": "1.5.1",
  "date": "2026-12-20",
  "notes": {
    "en": [
      { "kind": "fixed", "text": "Export works again: all 8 bundled templates render to MP4, including single clips, two-clip joins, titles and clips with sound." },
      { "kind": "fixed", "text": "Template text is readable again: titles, buttons and prices keep their intended size in vertical and horizontal videos." }
    ],
    "zh-CN": [
      { "kind": "fixed", "text": "导出恢复正常：8 个自带模板都能导出 MP4，单段、双段拼接、叠标题和带声音的片段都通过。" },
      { "kind": "fixed", "text": "模板文字恢复可读：竖屏和横屏视频里，标题、按钮和价格都保持应有的字号。" }
    ],
    "ja": [
      { "kind": "fixed", "text": "書き出しが復旧しました。同梱の 8 テンプレートすべてが MP4 を生成し、単一クリップ、2 クリップの結合、タイトル、音声付きクリップも通ります。" },
      { "kind": "fixed", "text": "テンプレートの文字が読みやすくなりました。縦型・横型ともにタイトル、ボタン、価格が正しいサイズで表示されます。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "내보내기가 복구되었습니다. 기본 제공 템플릿 8개가 모두 MP4로 렌더링되며, 단일 클립, 두 클립 연결, 제목, 소리가 있는 클립도 통과합니다." },
      { "kind": "fixed", "text": "템플릿 글자가 다시 읽기 쉬워졌습니다. 세로·가로 영화에서 제목, 버튼, 가격이 의도한 크기를 유지합니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "La exportación funciona de nuevo: las 8 plantillas incluidas generan MP4, incluidos clips simples, unión de dos clips, títulos y clips con sonido." },
      { "kind": "fixed", "text": "El texto de las plantillas vuelve a ser legible: títulos, botones y precios conservan su tamaño en vídeos verticales y horizontales." }
    ]
  }
};

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b` (x.y.z; a pre-release is older than its release). */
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
