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
  "version": "1.9.2",
  "date": "2026-12-22",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "The toolbox is now a plain-language Feature Panel: 78 local actions have Chinese-readable names, a one-line description and a ready-to-run sample. No function names or JSON needed."
      },
      {
        "kind": "new",
        "text": "Added search to the Feature Panel: find an action by what it does (e.g. duck, caption, trim), not by a code name."
      },
      {
        "kind": "improved",
        "text": "Feature results are explained in plain language, with long lists folded so they do not flood the panel."
      },
      {
        "kind": "fixed",
        "text": "Unknown export blockers no longer show raw error codes; they now give a sentence you can act on."
      },
      {
        "kind": "fixed",
        "text": "Localized stray English button hints in the crop and trim tools and the asset finder."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "「工具箱」改成了看得懂的「功能面板」：78 项本地能力都有中文名字、一句话说明和可直接运行的示例，不用再记函数名、填 JSON。"
      },
      {
        "kind": "new",
        "text": "功能面板加了搜索：按功能作用找（如闪避、字幕、修剪），不用再一项项翻。"
      },
      {
        "kind": "improved",
        "text": "结果改用中文解读，长列表自动折叠，不再刷屏。"
      },
      {
        "kind": "fixed",
        "text": "导出被暂停时不再显示英文错误码，改成人话提示。"
      },
      {
        "kind": "fixed",
        "text": "裁剪、修剪和素材查找里几处写死的英文按钮提示已本地化。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "「ツールボックス」を分かりやすい「機能パネル」に変更。78件のローカル機能に日本語の名前、説明、そのまま実行できるサンプルを付けました。関数名や JSON は不要です。"
      },
      {
        "kind": "new",
        "text": "機能パネルに検索を追加。コード名ではなく動作（ダッキング、字幕、トリムなど）で探せます。"
      },
      {
        "kind": "improved",
        "text": "結果を分かりやすい表現で表示し、長い一覧は折りたたんで画面を埋めません。"
      },
      {
        "kind": "fixed",
        "text": "書き出し停止時に英語のエラーコードを出さず、対処できる文に変えました。"
      },
      {
        "kind": "fixed",
        "text": "トリミング、クロップ、素材検索に残っていた英語のボタン文言をローカライズしました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "「도구 상자」를 알기 쉬운 「기능 패널」로 바꿨습니다. 78개 로컬 기능에 한국어 이름, 설명, 바로 실행되는 예제를 넣었습니다. 함수 이름이나 JSON이 필요 없습니다."
      },
      {
        "kind": "new",
        "text": "기능 패널에 검색을 추가했습니다. 코드 이름이 아니라 동작(더킹, 자막, 트리밍)으로 찾을 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "결과를 알기 쉬운 문구로 보여주고, 긴 목록은 접어서 화면을 채우지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "내보내기가 일시 중지될 때 영어 오류 코드 대신 조치할 수 있는 문장을 보여줍니다."
      },
      {
        "kind": "fixed",
        "text": "자르기, 트리밍, 자산 찾기에 남아 있던 영어 버튼 문구를 현지화했습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "El \"cuadro de herramientas\" ahora es un \"Panel de funciones\" fácil de entender: 78 acciones locales tienen nombre en español, una descripción y un ejemplo listo para ejecutar. Sin nombres de función ni JSON."
      },
      {
        "kind": "new",
        "text": "Añadida búsqueda al panel: encuentra una función por lo que hace (duck, subtítulos, recorte), no por un código."
      },
      {
        "kind": "improved",
        "text": "Los resultados se explican en lenguaje claro y las listas largas se pliegan para no llenar el panel."
      },
      {
        "kind": "fixed",
        "text": "Los bloqueos desconocidos de exportación ya no muestran códigos de error en inglés, sino una frase accionable."
      },
      {
        "kind": "fixed",
        "text": "Localizadas las indicaciones en inglés de los botones de recorte, trim y búsqueda de recursos."
      }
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
