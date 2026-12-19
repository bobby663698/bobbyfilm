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
  "version": "1.2.5",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "fixed",
        "text": "The Community breadcrumb's first word is now a real back button: clicking 社区 from 帖子 or any deeper page returns to the Community home."
      }
    ],
    "zh-CN": [
      {
        "kind": "fixed",
        "text": "社区面包屑里的「社区」现在是真的返回按钮：从帖子或更深的社区页面点它，都会直接回到社区首页。"
      }
    ],
    "ja": [
      {
        "kind": "fixed",
        "text": "コミュニティのパンくずの最初の語が戻るボタンになりました。投稿やさらに深いページから「コミュニティ」をクリックするとホームに戻ります。"
      }
    ],
    "ko": [
      {
        "kind": "fixed",
        "text": "커뮤니티 경로의 첫 단어가 실제 뒤로 가기 버튼이 되었습니다. 게시물이나 더 깊은 페이지에서 커뮤니티를 클릭하면 홈으로 돌아갑니다."
      }
    ],
    "es": [
      {
        "kind": "fixed",
        "text": "La primera palabra de la ruta de la Comunidad ahora es un botón de vuelta real: al pulsar Comunidad desde Publicaciones o una página más profunda se vuelve al inicio."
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
