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
  "version": "1.2.3",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "The Community home now shows Featured posts from the official feed, with covers and titles, and its banner cycles through films, posts, skills and packs."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "社区首页现在会显示官方社区的「精选帖子」（带封面和标题），顶部横幅也会轮流展示影片、帖子、技能和素材包。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "コミュニティのホームに公式の「おすすめ投稿」が表示されるようになり、バナーは映画・投稿・スキル・素材パックを順に切り替えます。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "커뮤니티 홈에 공식 「추천 게시물」이 표시되고, 배너는 영화·게시물·스킬·소재 팩을 번갈아 보여줍니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "La portada de la Comunidad muestra ahora las Publicaciones destacadas del feed oficial, y el banner alterna películas, publicaciones, habilidades y paquetes."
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
