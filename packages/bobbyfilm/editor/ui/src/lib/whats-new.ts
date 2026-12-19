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
  "version": "1.5.0",
  "date": "2026-12-19",
  "notes": {
    "en": [
      { "kind": "new", "text": "Automatic captions work offline from the first launch: Whisper Base is built into the app, so speech-to-text needs no download, no account and no API key." },
      { "kind": "improved", "text": "The speech model now appears as installed and on in Settings → Services → Local services, and is picked for captions automatically." }
    ],
    "zh-CN": [
      { "kind": "new", "text": "自动字幕开箱即用：Whisper Base 语音模型已内置在软件里，从声音生成字幕不用下载、不用账号、不用填 API 密钥。" },
      { "kind": "improved", "text": "语音模型现在会在「设置 → 服务 → 本地服务」里显示为已安装、已开启，并自动用于字幕生成。" }
    ],
    "ja": [
      { "kind": "new", "text": "自動字幕が起動直後からオフラインで使えます。Whisper Base 音声モデルをアプリに同梱したので、音声からの文字起こしにダウンロードもアカウントも API キーも不要です。" },
      { "kind": "improved", "text": "音声モデルが「設定 → サービス → ローカルサービス」にインストール済み・オンで表示され、字幕に自動で使われます。" }
    ],
    "ko": [
      { "kind": "new", "text": "자동 자막이 첫 실행부터 오프라인으로 동작합니다. Whisper Base 음성 모델을 앱에 포함해 다운로드, 계정, API 키 없이 음성을 텍스트로 바꿉니다." },
      { "kind": "improved", "text": "음성 모델이 설정 → 서비스 → 로컬 서비스에 설치됨·켜짐으로 표시되고 자막에 자동으로 사용됩니다." }
    ],
    "es": [
      { "kind": "new", "text": "Los subtítulos automáticos funcionan sin conexión desde el primer inicio: Whisper Base viene incluido, así que transcribir voz no necesita descarga, cuenta ni clave de API." },
      { "kind": "improved", "text": "El modelo de voz aparece ahora como instalado y activo en Ajustes → Servicios → Servicios locales, y se usa automáticamente para los subtítulos." }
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
