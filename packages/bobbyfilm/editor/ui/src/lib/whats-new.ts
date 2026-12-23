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
  "version": "1.9.6",
  "date": "2026-12-23",
  "notes": {
    "en": [
      { "kind": "fixed", "text": "Queued exports now freeze the timeline text correctly, so a late edit cannot change a render that already started." },
      { "kind": "fixed", "text": "A page stuck in an infinite loop now reports the exact reason within 15 seconds instead of a vague 45-second timeout." },
      { "kind": "fixed", "text": "Timelines kept under timelines/ are recognised as parts of their project, and a linked folder outside the project can no longer pose as one." }
    ],
    "zh-CN": [
      { "kind": "fixed", "text": "排队导出现在能正确锁定提交时的时间线，导出过程中再改工程不会影响正在渲染的成片。" },
      { "kind": "fixed", "text": "页面死循环卡住时，15 秒内就会报出「页面代码仍在运行」的具体原因，不再等到 45 秒才给笼统超时。" },
      { "kind": "fixed", "text": "timelines/ 下的分时间线现在被正确认作项目的一部分，项目外的链接文件夹不能再冒充项目内时间线。" }
    ],
    "ja": [
      { "kind": "fixed", "text": "書き出し待ちのジョブが提出時のタイムラインを正しく固定し、あとから編集しても進行中の映像に影響しません。" },
      { "kind": "fixed", "text": "無限ループで止まったページは45秒の曖昧なタイムアウトではなく、15秒以内に「ページのコードが実行中」と具体的に知らせます。" },
      { "kind": "fixed", "text": "timelines/ 以下のタイムラインがプロジェクトの一部として認識され、外部のリンクフォルダーがプロジェクト内になりすませなくなりました。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "내보내기 대기 작업이 제출 시점의 타임라인을 올바르게 고정하여, 이후 편집이 진행 중인 렌더에 영향을 주지 않습니다." },
      { "kind": "fixed", "text": "무한 루프로 멈춘 페이지는 45초의 모호한 시간 초과 대신 15초 안에 \"페이지 코드가 계속 실행 중\"이라는 구체적인 이유를 알려줍니다." },
      { "kind": "fixed", "text": "timelines/ 아래의 타임라인이 프로젝트의 일부로 올바르게 인식되며, 프로젝트 외부의 링크 폴더가 프로젝트 내부로 위장할 수 없습니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "Las exportaciones en cola congelan ahora correctamente la línea de tiempo enviada: editar después no altera el vídeo en curso." },
      { "kind": "fixed", "text": "Una página atascada en un bucle infinito informa en 15 segundos de la causa exacta, en lugar de un tiempo de espera genérico de 45." },
      { "kind": "fixed", "text": "Las líneas de tiempo bajo timelines/ se reconocen como parte del proyecto y una carpeta enlazada externa ya no puede hacerse pasar por una propia." }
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
