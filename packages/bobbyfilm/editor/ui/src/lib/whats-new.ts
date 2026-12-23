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
  "version": "1.9.5",
  "date": "2026-12-23",
  "notes": {
    "en": [
      { "kind": "fixed", "text": "Pages whose files are missing now mark their clips with the exact missing file and the right length, and clear the mark as soon as the file is put back." },
      { "kind": "fixed", "text": "The Review Center now has a permanent button on the player bar; you no longer need to export a video first to find it." },
      { "kind": "fixed", "text": "The layout menu now offers the Focus and Review layouts in the editing view too, not only in free-form workbenches." },
      { "kind": "fixed", "text": "Fixed two long-standing test fixtures that used the old window.bobby API instead of window.film." }
    ],
    "zh-CN": [
      { "kind": "fixed", "text": "页面缺素材时，时间线上会直接标出缺哪个文件、并按页面真实时长排布；把文件补回去后标记立即消失。" },
      { "kind": "fixed", "text": "画面工具条上现在一直有「审片中心」按钮，不用先导出视频才能找到它。" },
      { "kind": "fixed", "text": "布局菜单里「专注画面」「审片对照」在剪辑页也能直接选，不再只出现在自由布局工作台。" },
      { "kind": "fixed", "text": "修复两项一直用旧 window.bobby 接口导致失败的测试样例，改用现行 window.film 接口。" }
    ],
    "ja": [
      { "kind": "fixed", "text": "素材が足りないページは、不足ファイル名と正しい長さでクリップに表示され、ファイルを戻すとすぐに解除されます。" },
      { "kind": "fixed", "text": "「審査センター」が再生バーに常時表示されるようになり、先に書き出さなくても開けます。" },
      { "kind": "fixed", "text": "編集画面のレイアウトメニューでも「映像に集中」「審査（タイムライン付き）」を選べます。" },
      { "kind": "fixed", "text": "古い window.bobby を使っていた2件のテストを現行の window.film に修正しました。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "파일이 없는 페이지는 누락된 파일명과 실제 길이로 클립에 표시되며, 파일을 복원하면 표시가 즉시 사라집니다." },
      { "kind": "fixed", "text": "검수 센터가 재생 막대에 항상 표시되어 먼저 내보내지 않아도 열 수 있습니다." },
      { "kind": "fixed", "text": "편집 화면의 레이아웃 메뉴에서도 '화면 집중'과 '타임라인 검수'를 바로 고를 수 있습니다." },
      { "kind": "fixed", "text": "오래된 window.bobby API를 쓰던 테스트 2건을 현재의 window.film API로 수정했습니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "Las páginas con archivos faltantes marcan ahora sus clips con el archivo exacto y su duración real; la marca desaparece al restaurarlo." },
      { "kind": "fixed", "text": "El Centro de revisión tiene ahora un botón permanente en la barra del reproductor; ya no hace falta exportar primero para encontrarlo." },
      { "kind": "fixed", "text": "Los diseños «Centrarse en la imagen» y «Revisar con línea de tiempo» también aparecen en la vista de edición." },
      { "kind": "fixed", "text": "Se corrigieron dos pruebas que aún usaban la antigua API window.bobby en lugar de window.film." }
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
