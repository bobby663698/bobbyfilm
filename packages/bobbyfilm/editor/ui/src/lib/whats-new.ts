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
  "version": "1.5.2",
  "date": "2026-12-20",
  "notes": {
    "en": [
      {
        "kind": "improved",
        "text": "Speech cuts can read the selected clip's own transcript (with your corrections) without importing a JSON file, and also accept transcripts that use the token field."
      },
      {
        "kind": "fixed",
        "text": "Local transcription works offline from the first launch: the built-in Whisper Base is now actually used by the transcription service and gives word-level times."
      },
      {
        "kind": "fixed",
        "text": "Bundled skills are registered under their real names; older names such as local/xxx and short names still open the same skill."
      },
      {
        "kind": "new",
        "text": "Skill pages now check your computer and say whether a skill's scripts can run here, what is missing, or whether it needs a service beyond BobbyFilm."
      }
    ],
    "zh-CN": [
      {
        "kind": "improved",
        "text": "口播精剪面板可以直接读所选片段自己的转写稿（连同你手改过的词），不用再导入 JSON；转写输出的 token 字段也能识别。"
      },
      {
        "kind": "fixed",
        "text": "离线转写打通了：内置的 Whisper Base 现在会被本地转写服务真正调用，断网也能出带词级时间的稿子。"
      },
      {
        "kind": "fixed",
        "text": "内置技能改用正确的登记名；旧的 local/xxx 写法和短名也照样能打开同一个技能。"
      },
      {
        "kind": "new",
        "text": "技能页现在会检测本机环境，标出这个技能是本机可执行、还缺依赖（并写明缺什么），还是需要外部服务。"
      }
    ],
    "ja": [
      {
        "kind": "improved",
        "text": "音声カットは、選択したクリップ自身の文字起こし（手修正済みの語も含む）を JSON を読み込まずに使えるようになり、token フィールドの文字起こしも受け付けます。"
      },
      {
        "kind": "fixed",
        "text": "オフライン文字起こしがつながりました。内蔵の Whisper Base がローカル書き起こしサービスから実際に使われ、初回から語ごとの時刻を返します。"
      },
      {
        "kind": "fixed",
        "text": "同梱スキルは正しい登録名になりました。local/xxx や短い名前の古い書き方でも同じスキルが開きます。"
      },
      {
        "kind": "new",
        "text": "スキルページがこのパソコンの環境を調べ、そのスキルのスクリプトがここで動くか、何が足りないか、BobbyFilm 以外のサービスが必要かを表示します。"
      }
    ],
    "ko": [
      {
        "kind": "improved",
        "text": "음성 컷은 고른 클립 자체의 전사(직접 고친 단어 포함)를 JSON 업로드 없이 바로 읽으며, token 필드를 쓰는 전사도 받아들입니다."
      },
      {
        "kind": "fixed",
        "text": "오프라인 전사가 연결되었습니다. 내장 Whisper Base가 로컬 전사 서비스에서 실제로 쓰이고 첫 실행부터 단어별 시간을 줍니다."
      },
      {
        "kind": "fixed",
        "text": "기본 제공 스킬이 올바른 등록 이름으로 바뀌었고, local/xxx나 짧은 이름 같은 예전 표기로도 같은 스킬이 열립니다."
      },
      {
        "kind": "new",
        "text": "스킬 페이지가 이 컴퓨터의 환경을 확인해, 스킬 스크립트가 여기서 실행되는지, 무엇이 빠졌는지, BobbyFilm 밖의 서비스가 필요한지 알려 줍니다."
      }
    ],
    "es": [
      {
        "kind": "improved",
        "text": "Los cortes de voz leen ya la transcripción del propio clip seleccionado (con tus correcciones) sin importar un JSON, y aceptan transcripciones que usan el campo token."
      },
      {
        "kind": "fixed",
        "text": "La transcripción local funciona sin conexión desde el primer arranque: el Whisper Base incluido ya lo usa de verdad el servicio de transcripción y da tiempos por palabra."
      },
      {
        "kind": "fixed",
        "text": "Las skills incluidas usan su nombre de registro real; los nombres antiguos como local/xxx y los cortos siguen abriendo la misma skill."
      },
      {
        "kind": "new",
        "text": "La página de cada skill comprueba tu ordenador y dice si sus scripts se ejecutan aquí, qué falta o si necesita un servicio fuera de BobbyFilm."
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
