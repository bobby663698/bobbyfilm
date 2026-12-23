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
  "version": "1.9.7",
  "date": "2026-12-23",
  "notes": {
    "en": [
      { "kind": "fixed", "text": "The 78-item toolbox now explains its results in plain language instead of English engine notes, states clearly that it only runs local checks and never changes your project, and stacks its list above the result when the side panel is narrow." },
      { "kind": "fixed", "text": "The batch review center now closes with the Esc key as well as the close button." }
    ],
    "zh-CN": [
      { "kind": "fixed", "text": "功能面板 78 项的运行结果全部改成中文人话，明确写清「只做本地自检、不会改动工程」，窄栏时自动改为上下排布，结果不再挤成竖条。" },
      { "kind": "fixed", "text": "批量审片中心现在按 Esc 也能关闭，不用再去找右上角的小叉。" }
    ],
    "ja": [
      { "kind": "fixed", "text": "78項目のツールボックスの結果が英語の内部メモではなく分かりやすい日本語になり、「ローカルで確認するだけでプロジェクトは変更しない」と明記。狭いパネルでは上下配置に切り替えて結果が読みやすくなりました。" },
      { "kind": "fixed", "text": "一括審査センターは閉じるボタンに加えて Esc キーでも閉じられるようになりました。" }
    ],
    "ko": [
      { "kind": "fixed", "text": "78개 기능 도구 상자의 결과가 영문 내부 메모 대신 알기 쉬운 한국어로 표시되며, \"로컬 점검만 수행하고 프로젝트는 변경하지 않습니다\"라고 명확히 안내합니다. 좁은 패널에서는 위아래 배치로 전환되어 결과가 읽기 쉬워졌습니다." },
      { "kind": "fixed", "text": "일괄 검토 센터를 닫기 버튼뿐 아니라 Esc 키로도 닫을 수 있습니다." }
    ],
    "es": [
      { "kind": "fixed", "text": "El panel de 78 funciones muestra ahora resultados en lenguaje claro en lugar de notas internas en inglés, indica que solo comprueba en local y no modifica el proyecto, y cambia a disposición vertical cuando el panel es estrecho." },
      { "kind": "fixed", "text": "El centro de revisión por lotes se cierra también con la tecla Esc, además del botón de cerrar." }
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
