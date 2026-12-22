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
  "version": "1.9.3",
  "date": "2026-12-22",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Fill a picture from your own library: find a shot by what was said or by a label, and drop it in as a silent close-up over one sentence."
      },
      {
        "kind": "new",
        "text": "The library-fill picker sits next to the Fill picture button in the speech review bar — search, pick a shot, then fill. No JSON, no function names."
      },
      {
        "kind": "improved",
        "text": "Library shots are resolved only from this project’s own media; a shot from another project or a made-up path is refused."
      },
      {
        "kind": "fixed",
        "text": "After a library fill is applied, the chosen shot is cleared so the next fill starts fresh."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "可以从自己的素材库补画面：按台词或标签找到一段画面，作为静音特写补到一句话上。"
      },
      {
        "kind": "new",
        "text": "台词审片栏的「补画面」旁新增「从素材库补画面」：搜索、选一段、补进来，不用填 JSON、不用记函数名。"
      },
      {
        "kind": "improved",
        "text": "素材库画面只从本项目自己的媒体里解析，别的项目或不存在的路径一律拒绝。"
      },
      {
        "kind": "fixed",
        "text": "补画面应用后清除所选素材，下一次补画面从干净状态开始。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "自分のライブラリから映像を補えるようになりました。台词やラベルで場面を探し、無音のカットアップとして一文に重ねます。"
      },
      {
        "kind": "new",
        "text": "台词レビューbarの「映像を補う」の隣に「ライブラリから補う」を追加。検索して選ぶだけ、JSONも関数名も不要です。"
      },
      {
        "kind": "improved",
        "text": "ライブラリ映像はこのプロジェクト自身のメディアからのみ解決され、别プロジェクトや不正なパスは拒否されます。"
      },
      {
        "kind": "fixed",
        "text": "補完適用後は選択した映像をクリアし、次回はクリーンな状態から始まります。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "내 라이브러리에서 화면을 채울 수 있습니다. 대사나 라벨로 장면을 찾아 무음 클로즈업으로 한 문장 위에 넣습니다."
      },
      {
        "kind": "new",
        "text": "대사 검토 바의 “화면 채우기” 옆에 “라이브러리에서 채우기”를 추가했습니다. 검색하고 고르기만 하면 되며 JSON이나 함수 이름이 필요 없습니다."
      },
      {
        "kind": "improved",
        "text": "라이브러리 장면은 이 프로젝트 자체 미디어에서만 해석되며, 다른 프로젝트나 잘못된 경로는 거부됩니다."
      },
      {
        "kind": "fixed",
        "text": "채우기를 적용한 뒤 선택한 장면을 지워 다음번이 깨끗한 상태에서 시작됩니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Rellena un plano desde tu propia biblioteca: busca por lo dicho o por una etiqueta y colócalo como primer plano sin sonido sobre una frase."
      },
      {
        "kind": "new",
        "text": "Añadido «Rellenar desde la biblioteca» junto a «Rellenar plano» en la barra de revisión: busca, elige y rellena, sin JSON ni nombres de función."
      },
      {
        "kind": "improved",
        "text": "Los planos se resuelven solo desde los medios de este proyecto; se rechazan los de otro proyecto o una ruta inventada."
      },
      {
        "kind": "fixed",
        "text": "Tras aplicar, se limpia el plano elegido para que el próximo relleno empiece limpio."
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
