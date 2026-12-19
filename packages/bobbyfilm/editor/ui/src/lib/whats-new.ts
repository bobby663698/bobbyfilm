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
  "version": "1.2.4",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "improved",
        "text": "The Community banner now fills each slide with its cover, shows a short description, and cycles through films, posts, skills, packs and assets — with no author line."
      }
    ],
    "zh-CN": [
      {
        "kind": "improved",
        "text": "社区顶部横幅现在会用封面铺满整张、显示一行简介，并在影片、帖子、技能、素材包和素材之间轮流切换；不再显示作者。"
      }
    ],
    "ja": [
      {
        "kind": "improved",
        "text": "コミュニティのバナーがカバーでいっぱいに表示され、短い紹介文が添えられ、映画・投稿・スキル・素材パック・素材を順に切り替えます。著者は表示しません。"
      }
    ],
    "ko": [
      {
        "kind": "improved",
        "text": "커뮤니티 배너가 표지로 꽉 채워지고 짧은 소개가 표시되며 영화·게시물·스킬·소재 팩·소재를 번갈아 보여줍니다. 작성자는 표시하지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "improved",
        "text": "El banner de la Comunidad ahora se llena con su portada, muestra una breve descripción y alterna películas, publicaciones, habilidades, paquetes y recursos, sin mostrar al autor."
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
