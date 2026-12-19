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
  "version": "1.3.0",
  "date": "2026-12-19",
  "notes": {
    "en": [
      { "kind": "new", "text": "One-sentence film: type one line in the project's New menu or empty page and get a 12-second, three-scene draft you can edit at once." },
      { "kind": "new", "text": "Batch export: select several projects in the library and queue 720p, 1080p or default H.264 renders in one pass." },
      { "kind": "new", "text": "Phone preview: a finished export can now make a Wi-Fi QR link, so a phone on the same network can open the video." },
      { "kind": "improved", "text": "Checked and surfaced the library's tags, ratings, collections and filters for reusable footage and music." },
      { "kind": "improved", "text": "Checked Community remix, caption generation and translation, so the existing actions work as expected." }
    ],
    "zh-CN": [
      { "kind": "new", "text": "一句话成片：在项目的「新建」菜单或空白页输入一句话，直接生成 12 秒三幕草稿，创建后就能继续剪辑。" },
      { "kind": "new", "text": "批量导出：在项目库多选项目，一次排好 720p、1080p 或默认高清的导出任务，按顺序渲染。" },
      { "kind": "new", "text": "手机扫码预览：导出完成后可以生成同一 Wi-Fi 下的扫码链接，手机直接打开视频。" },
      { "kind": "improved", "text": "核对并补齐素材库入口：标签、星级、合集和筛选现在更方便复用素材与音乐。" },
      { "kind": "improved", "text": "核对社区做同款、字幕生成与翻译，现有功能可以直接按预期使用。" }
    ],
    "ja": [
      { "kind": "new", "text": "一文で映画：プロジェクトの「新規」メニューや空ページに一文を入力すると、12秒・3シーンの下書きが作られ、そのまま編集できます。" },
      { "kind": "new", "text": "一括書き出し：ライブラリで複数のプロジェクトを選び、720p、1080p、標準のH.264書き出しをまとめてキューに入れられます。" },
      { "kind": "new", "text": "スマホプレビュー：書き出し完了後、同じWi-Fi用のQRリンクを作り、スマホで動画を開けます。" },
      { "kind": "improved", "text": "素材ライブラリのタグ、評価、コレクション、フィルターを確認し、素材や音楽の再利用をしやすくしました。" },
      { "kind": "improved", "text": "コミュニティの「同じものを作る」、字幕生成と翻訳を確認し、既存の操作が期待どおり使えます。" }
    ],
    "ko": [
      { "kind": "new", "text": "한 문장 영화: 프로젝트의 새로 만들기 메뉴나 빈 페이지에 한 문장을 입력하면 12초 3장면 초안이 만들어지고 바로 편집할 수 있습니다." },
      { "kind": "new", "text": "일괄 내보내기: 라이브러리에서 여러 프로젝트를 선택해 720p, 1080p 또는 기본 H.264 내보내기를 한 번에 대기열에 넣을 수 있습니다." },
      { "kind": "new", "text": "휴대폰 미리보기: 내보내기가 끝나면 같은 Wi-Fi용 QR 링크를 만들어 휴대폰에서 영상을 바로 열 수 있습니다." },
      { "kind": "improved", "text": "소재 라이브러리의 태그, 별점, 컬렉션, 필터를 확인하고 소재와 음악을 더 쉽게 재사용할 수 있게 했습니다." },
      { "kind": "improved", "text": "커뮤니티 리믹스, 자막 생성과 번역을 확인해 기존 기능이 정상적으로 동작합니다." }
    ],
    "es": [
      { "kind": "new", "text": "Película en una frase: escribe una línea en el menú Nuevo o en la página vacía y obtén un borrador de 12 segundos en tres escenas, listo para editar." },
      { "kind": "new", "text": "Exportación por lotes: selecciona varios proyectos en la biblioteca y pon en cola exportaciones H.264 a 720p, 1080p o la calidad habitual." },
      { "kind": "new", "text": "Vista previa en el móvil: al terminar una exportación, crea un enlace QR para la misma Wi-Fi y abre el vídeo en el teléfono." },
      { "kind": "improved", "text": "Se revisaron y habilitaron las etiquetas, valoraciones, colecciones y filtros de la biblioteca para reutilizar material y música." },
      { "kind": "improved", "text": "Se revisaron Remezclar en la Comunidad, la generación de subtítulos y su traducción para que las acciones existidas funcionen como se espera." }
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
