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
  "version": "2.0.5",
  "date": "2026-12-26",
  "notes": {
    "zh-CN": [
      { "kind": "fixed", "text": "修复导出时调色与防抖副本的查询参数识别，稳像后的片段现在能稳定导出。" },
      { "kind": "fixed", "text": "修复逐帧缩略图生成对ffmpeg管道的依赖，帧预览不再因大图或临时文件失败。" },
      { "kind": "fixed", "text": "修复导出封面失败重试时封面列表尚未加载就点击导出的问题。" },
      { "kind": "fixed", "text": "改进工作台模式切换与预览等待时序，减少慢机器上的等待失败。" }
    ],
    "en": [
      { "kind": "fixed", "text": "Fixed graded and steadied-copy query handling during export, so stabilized clips export steadily." },
      { "kind": "fixed", "text": "Fixed frame thumbnail generation to use ffmpeg pipes instead of temporary files, avoiding failures on large frames." },
      { "kind": "fixed", "text": "Fixed cover-failure retry clicking Export before the cover list had finished loading." },
      { "kind": "fixed", "text": "Improved workbench mode switching and preview readiness timing on slower machines." }
    ],
    "ja": [
      { "kind": "fixed", "text": "書き出し時のグレード・手ブレ補正コピーのクエリ判定を修正し、補正したクリップが安定して書き出されるようにしました。" },
      { "kind": "fixed", "text": "フレームサムネイル生成をffmpegパイプ方式に変更し、大きなフレームや一時ファイルによる失敗を防ぎました。" },
      { "kind": "fixed", "text": "カバー失敗の再試行で、カバー一覧の読み込み前に書き出しを押してしまう問題を修正しました。" },
      { "kind": "fixed", "text": "作業台モード切替とプレビュー待機のタイミングを改善し、低速環境での待機失敗を減らしました。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "내보내기 시 색보정·흔들림 보정 복사본 쿼리 처리를 수정해 보정된 클립이 안정적으로 내보내지도록 했습니다." },
      { "kind": "fixed", "text": "프레임 썸네일 생성을 ffmpeg 파이프 방식으로 바꿔 큰 프레임이나 임시 파일로 인한 실패를 방지했습니다." },
      { "kind": "fixed", "text": "커버 실패 재시도 시 커버 목록이 로드되기 전에 내보내기를 누르던 문제를 수정했습니다." },
      { "kind": "fixed", "text": "작업대 모드 전환과 미리보기 대기 타이밍을 개선해 느린 환경에서의 대기 실패를 줄였습니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "Se corrigió el manejo de las copias con color y estabilización al exportar, para que los clips estabilizados se exporten sin fallos." },
      { "kind": "fixed", "text": "Se cambió la generación de miniaturas de fotogramas a tuberías de ffmpeg, evitando fallos con imágenes grandes o archivos temporales." },
      { "kind": "fixed", "text": "Se corrigió el reintento de portada al pulsar Exportar antes de que cargara la lista de portadas." },
      { "kind": "fixed", "text": "Se mejoraron el cambio de modo del espacio de trabajo y la espera de la vista previa en equipos lentos." }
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
