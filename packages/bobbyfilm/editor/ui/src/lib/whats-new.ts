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
  "version": "2.0.4",
  "date": "2026-12-26",
  "notes": {
    "zh-CN": [
      { "kind": "fixed", "text": "修复防抖（画面稳定）副本生成后预览不播放、检查器不显示进度的问题。" },
      { "kind": "fixed", "text": "修复预览调色副本地址参数不一致，调色后的画面能立即在预览中生效。" },
      { "kind": "fixed", "text": "修复点击功能面板时时间线选中被清空、应用功能后无法撤销的问题。" },
      { "kind": "fixed", "text": "升级安装器在文件被占用时现在会把具体路径写入诊断日志，便于定位失败原因。" }
    ],
    "en": [
      { "kind": "fixed", "text": "Fixed the steadied-copy preview: the inspector now reports progress and the preview plays the stabilized copy." },
      { "kind": "fixed", "text": "Fixed a graded-copy URL mismatch so color grades take effect in the preview right away." },
      { "kind": "fixed", "text": "Fixed the capability panel clearing the timeline selection and losing the undo snapshot right after applying." },
      { "kind": "fixed", "text": "The updater installer now logs the exact busy file path to a diagnostic log when an upgrade is blocked." }
    ],
    "ja": [
      { "kind": "fixed", "text": "手ブレ補正コピーの生成後、インスペクターに進捗が表示されプレビューで再生されない問題を修正しました。" },
      { "kind": "fixed", "text": "プレビューのグレードコピーURLの不一致を修正し、色補正がすぐに反映されるようにしました。" },
      { "kind": "fixed", "text": "機能パネルを開くとタイムラインの選択が解除され、適用直後に元に戻せなくなる問題を修正しました。" },
      { "kind": "fixed", "text": "アップデート時にファイルが使用中でブロックされた場合、対象パスを診断ログへ記録するようにしました。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "흔들림 보정 복사본 생성 후 인스펙터 진행률이 표시되지 않고 미리보기에서 재생되지 않던 문제를 수정했습니다." },
      { "kind": "fixed", "text": "미리보기 색보정 복사본 URL 불일치를 수정해 적용한 색보정이 즉시 반영되도록 했습니다." },
      { "kind": "fixed", "text": "기능 패널을 열 때 타임라인 선택이 해제되고 적용 직후 실행 취소가 불가능해지던 문제를 수정했습니다." },
      { "kind": "fixed", "text": "업데이트 설치 중 파일이 사용 중일 때 해당 경로를 진단 로그에 기록하도록 개선했습니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "Se corrigió la vista previa de la copia estabilizada: el inspector muestra el progreso y la vista previa la reproduce." },
      { "kind": "fixed", "text": "Se corrigió la diferencia en la URL de la copia con color para que los ajustes se apliquen de inmediato en la vista previa." },
      { "kind": "fixed", "text": "Se corrigió que el panel de capacidades borrara la selección de la línea de tiempo e impidiera deshacer justo después de aplicar." },
      { "kind": "fixed", "text": "El instalador de actualizaciones registra ahora la ruta exacta del archivo ocupado en un registro de diagnóstico." }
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
