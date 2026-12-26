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
  "version": "2.0.3",
  "date": "2026-12-26",
  "notes": {
    "zh-CN": [
      { "kind": "new", "text": "8 套内置场景模板已复制进「我的项目」库，打开项目即可直接套用，不再只留在安装目录里。" },
      { "kind": "improved", "text": "离线社区缓存会在启动时自动重建，社区技能与插件在断网时也能正常浏览。" },
      { "kind": "improved", "text": "发版流水线改为直接发布到 GitHub Releases，今后打标签就会自动构建并上架，无需额外对象存储。" },
      { "kind": "fixed", "text": "修复右键菜单标题影响菜单项顺序、项目改名时的会话桥接、卸载清理与升级备份目录判定，以及搜索索引等待时序等问题。" }
    ],
    "en": [
      { "kind": "new", "text": "The 8 built-in scene templates are now seeded into your Projects library, ready to open directly instead of only living in the install folder." },
      { "kind": "improved", "text": "The offline community cache rebuilds automatically on launch, so community skills and plugins stay browsable without a connection." },
      { "kind": "improved", "text": "Release automation now publishes Windows builds straight to GitHub Releases on every version tag, with no separate object storage required." },
      { "kind": "fixed", "text": "Fixed context-menu heading rows shifting menu order, project-rename session bridging, uninstaller cleanup of the upgrade backup, and search-index timing." }
    ],
    "ja": [
      { "kind": "new", "text": "内蔵の8種類のシーンテンプレートが「プロジェクト」ライブラリにコピーされ、インストールフォルダーから探さずに直接開けます。" },
      { "kind": "improved", "text": "オフラインのコミュニティキャッシュが起動時に自動再構築され、通信がなくてもスキルやプラグインを閲覧できます。" },
      { "kind": "improved", "text": "リリース自動化がGitHub Releasesへ直接公開するようになり、タグを打つだけでWindows版がビルド・公開されます。" },
      { "kind": "fixed", "text": "右クリックメニューの見出しによる項目順のずれ、プロジェクト名変更時のセッション連携、アンインストール時のバックアップ削除、検索インデックスの待機順序を修正しました。" }
    ],
    "ko": [
      { "kind": "new", "text": "내장 장면 템플릿 8종이 프로젝트 라이브러리에 복사되어 설치 폴더에서 찾지 않고 바로 열 수 있습니다." },
      { "kind": "improved", "text": "오프라인 커뮤니티 캐시가 실행 시 자동으로 다시 만들어져 연결 없이도 스킬과 플러그인을 볼 수 있습니다." },
      { "kind": "improved", "text": "릴리스 자동화가 GitHub Releases에 직접 게시하므로 태그만 푸시하면 Windows 빌드가 자동으로 배포됩니다." },
      { "kind": "fixed", "text": "우클릭 메뉴 제목 행으로 항목 순서가 바뀌던 문제, 프로젝트 이름 변경 시 세션 연동, 제거 프로그램의 백업 정리, 검색 인덱스 대기 순서를 수정했습니다." }
    ],
    "es": [
      { "kind": "new", "text": "Las 8 plantillas de escena integradas ya se copian en tu biblioteca de proyectos y se abren directamente sin buscarlas en la carpeta de instalación." },
      { "kind": "improved", "text": "La caché sin conexión de la comunidad se reconstruye al iniciar, para que puedas consultar habilidades y complementos sin internet." },
      { "kind": "improved", "text": "La publicación automática sube ahora los builds de Windows directamente a GitHub Releases al etiquetar una versión, sin almacenamiento externo." },
      { "kind": "fixed", "text": "Se corrigió el orden de las entradas por el encabezado del menú contextual, el puente de sesiones al renombrar proyectos, la limpieza de la copia de seguridad al desinstalar y el tiempo de espera del índice de búsqueda." }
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
