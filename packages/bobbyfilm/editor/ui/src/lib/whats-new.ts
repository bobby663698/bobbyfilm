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
  "version": "1.2.1",
  "date": "2026-12-19",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "The 14 writing skills now ship inside BobbyFilm: a fresh install has them ready, no download needed."
      },
      {
        "kind": "new",
        "text": "The Community home has the new look: a featured banner and one-row shelves for films, posts, plugins, skills, packs and makers."
      },
      {
        "kind": "improved",
        "text": "The Community reads its featured lists, tutorials and stats straight from the official community, so it stays up to date."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "14 个写作技能现在随软件一起安装：全新安装即可直接使用，无需另外下载。"
      },
      {
        "kind": "new",
        "text": "社区首页换了新样子：顶部有精选横幅，影片、帖子、插件、技能、素材包和创作者各占一行货架。"
      },
      {
        "kind": "improved",
        "text": "社区精选、教程和统计直接读取官方社区，内容会跟着一起更新。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "14 個の執筆スキルがアプリに同梱されました。新規インストールですぐ使え、追加ダウンロードは不要です。"
      },
      {
        "kind": "new",
        "text": "コミュニティのホームが新しい見た目に：上部におすすめバナー、映画・投稿・プラグイン・スキル・素材パック・クリエイターが横一列に並びます。"
      },
      {
        "kind": "improved",
        "text": "コミュニティのおすすめ・チュートリアル・統計を公式コミュニティから直接読むため、内容が常に最新になります。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "14개의 글쓰기 스킬이 앱에 함께 제공됩니다. 새로 설치해도 바로 사용할 수 있으며 추가 다운로드가 필요 없습니다."
      },
      {
        "kind": "new",
        "text": "커뮤니티 홈이 새 모습으로 바뀌었습니다. 상단 추천 배너와 영화·게시물·플러그인·스킬·소재 팩·제작자별 가로 선반이 있습니다."
      },
      {
        "kind": "improved",
        "text": "커뮤니티 추천, 튜토리얼, 통계를 공식 커뮤니티에서 직접 읽어 내용이 항상 최신으로 유지됩니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Las 14 habilidades de escritura ahora se incluyen en BobbyFilm: una instalación nueva las tiene listas, sin descargar nada más."
      },
      {
        "kind": "new",
        "text": "La portada de la Comunidad tiene un aspecto nuevo: un banner destacado y filas de películas, publicaciones, plugins, habilidades, paquetes y creadores."
      },
      {
        "kind": "improved",
        "text": "La Comunidad lee sus destacados, tutoriales y estadísticas directamente de la comunidad oficial, así que se mantiene al día."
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
