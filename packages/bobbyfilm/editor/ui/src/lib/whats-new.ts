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
  "version": "1.2.6",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "fixed",
        "text": "Fixed the Community breadcrumb: the window's drag strip no longer covers 社区, so clicking it on 帖子 (or any deeper page) returns home instead of dragging or maximizing the window."
      }
    ],
    "zh-CN": [
      {
        "kind": "fixed",
        "text": "修好了社区面包屑：窗口顶部的拖拽条不再盖住「社区」，在帖子或更深的页面点它就能回到社区首页，不会再把窗口拖动或最大化。"
      }
    ],
    "ja": [
      {
        "kind": "fixed",
        "text": "コミュニティのパンくずを修正しました。ウィンドウのドラッグ領域が「コミュニティ」を覆わなくなり、投稿や深いページからクリックするとホームに戻ります（ドラッグや最大化はされません）。"
      }
    ],
    "ko": [
      {
        "kind": "fixed",
        "text": "커뮤니티 경로를 수정했습니다. 창 드래그 영역이 커뮤니티를 더 이상 덮지 않아 게시물이나 깊은 페이지에서 클릭하면 홈으로 돌아가고 창이 끌리거나 최대화되지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "fixed",
        "text": "Se corrigió la ruta de la Comunidad: la franja de arrastre de la ventana ya no cubre Comunidad, así que al hacer clic desde Publicaciones (o una página más profunda) se vuelve al inicio en vez de arrastrar o maximizar la ventana."
      }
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
