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
  "version": "1.2.2",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "improved",
        "text": "The Community breadcrumb is now a trail you can follow back: click Community, a place, or a kind to go up one level. The current page stays plain text."
      }
    ],
    "zh-CN": [
      {
        "kind": "improved",
        "text": "社区顶部的导航现在可以逐级返回：点“社区”、某个板块或某个分类，就能回到上一级；当前所在页保持不可点。"
      }
    ],
    "ja": [
      {
        "kind": "improved",
        "text": "コミュニティ上部のパンくずが順に戻れるようになりました。「コミュニティ」やカテゴリを押すと一つ上の階層に戻ります。現在のページはそのままです。"
      }
    ],
    "ko": [
      {
        "kind": "improved",
        "text": "커뮤니티 상단 경로를 단계별로 돌아갈 수 있습니다. 「커뮤니티」나 분류를 누르면 한 단계 위로 이동하고, 현재 페이지는 그대로 유지됩니다."
      }
    ],
    "es": [
      {
        "kind": "improved",
        "text": "La ruta de la Comunidad ahora se puede seguir hacia atrás: pulsa Comunidad, un lugar o una categoría para subir un nivel. La página actual sigue sin ser clicable."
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
