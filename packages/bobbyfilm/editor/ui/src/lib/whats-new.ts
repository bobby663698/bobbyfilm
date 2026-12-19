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
  "version": "1.4.0",
  "date": "2026-12-19",
  "notes": {
    "en": [
      { "kind": "new", "text": "Music and sound effects are now one tap away: open the Music or Sounds tab and press Get official packs to bring in the official, free-to-use tracks and effects." },
      { "kind": "improved", "text": "The audio library refreshes its pack list when you fetch, so newly published Community music and sounds show up without reinstalling." }
    ],
    "zh-CN": [
      { "kind": "new", "text": "音乐和音效一键到位：打开「音乐」或「音效」分类，点「一键获取官方素材包」，就把官方的免费可商用配乐和音效拿进素材库。" },
      { "kind": "improved", "text": "获取时会刷新素材包列表，社区新上架的音乐和音效不用重装就能看到。" }
    ],
    "ja": [
      { "kind": "new", "text": "音楽と効果音がワンタップで手に入ります。「音楽」または「効果音」タブを開き、「公式パックを取得」を押すと、公式の無料利用できるBGMと効果音がライブラリに入ります。" },
      { "kind": "improved", "text": "取得時にパック一覧を更新するので、コミュニティで新しく公開された音楽や効果音を再インストールなしで確認できます。" }
    ],
    "ko": [
      { "kind": "new", "text": "음악과 효과음을 한 번에 가져올 수 있습니다. '음악' 또는 '효과' 탭에서 '공식 팩 가져오기'를 누르면 무료로 쓸 수 있는 공식 BGM과 효과음이 라이브러리에 담깁니다." },
      { "kind": "improved", "text": "가져올 때 팩 목록을 새로 고침하므로 커뮤니티에 새로 올라온 음악과 효과음을 재설치 없이 볼 수 있습니다." }
    ],
    "es": [
      { "kind": "new", "text": "La música y los efectos están a un toque: abre la pestaña Música o Sonidos y pulsa Obtener paquetes oficiales para traer pistas y efectos oficiales de uso libre." },
      { "kind": "improved", "text": "Al obtener se actualiza la lista de paquetes, así que la música y los sonidos nuevos de la Comunidad aparecen sin reinstalar." }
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
