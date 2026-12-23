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
  "version": "1.9.8",
  "date": "2026-12-23",
  "notes": {
    "zh-CN": [
      { "kind": "new", "text": "功能面板里 6 项高频能力现在可以「应用到当前工程」：修剪片段、变速曲线、转场淡入淡出、缓动预设、关键帧批处理、音乐闪避；选片段点应用即改影片，点「撤销这次应用」可退回。其余 72 项明确标为「仅判定演示」。" },
      { "kind": "fixed", "text": "修复分享影片到社区时章节读取失败，以及从社区导入影片时清单缺失的问题；社区分享与导入恢复正常。" },
      { "kind": "fixed", "text": "修复打包后 CLI 仍停留在旧版本的问题，发版前会核对 asar、解包文件、CLI 与界面文案是否一致。" }
    ],
    "en": [
      { "kind": "new", "text": "Six everyday capabilities in the feature panel can now be applied to the current film: trim, speed curve, transition fade, easing preset, keyframes and music ducking. Pick a clip, press Apply, and 'Undo this apply' takes it back. The other 72 are clearly marked as decision-only demos." },
      { "kind": "fixed", "text": "Fixed sharing a film to the Community (chapter reading failed) and importing a listed film (listing was missing)." },
      { "kind": "fixed", "text": "Fixed packed CLI staying on an old version; releases now verify asar, unpacked files, CLI and UI text all match." }
    ],
    "ja": [
      { "kind": "new", "text": "機能パネルの主要 6 項目を「現在のプロジェクトに適用」できるようになりました：トリム、速度カーブ、トランジション、イージング、キーフレーム、音楽ダッキング。クリップを選んで適用し、「この適用を取り消す」で戻せます。他 72 項目は判定のみと明記しています。" },
      { "kind": "fixed", "text": "コミュニティへの共有時のチャプター読み取り失敗と、コミュニティからの読み込み時の一覧取得失敗を修正しました。" },
      { "kind": "fixed", "text": "パッケージ内の CLI が古いバージョンのままになる問題を修正し、発版前に asar・解包・CLI・UI の一致を検証します。" }
    ],
    "ko": [
      { "kind": "new", "text": "기능 패널의 주요 6개 항목을 \"현재 프로젝트에 적용\"할 수 있습니다: 트림, 속도 곡선, 전환 페이드, 이징 프리셋, 키프레임, 음악 더킹. 클립을 고르고 적용하며 '이 적용 되돌리기'로 되돌릴 수 있습니다. 나머지 72개는 판정 전용으로 표시됩니다." },
      { "kind": "fixed", "text": "커뮤니티 공유 시 챕터 읽기 실패와 커뮤니티에서 가져올 때 목록 누락 문제를 수정했습니다." },
      { "kind": "fixed", "text": "패키지의 CLI가 이전 버전으로 남던 문제를 수정하고 배포 전 asar·언팩·CLI·UI 일치를 검증합니다." }
    ],
    "es": [
      { "kind": "new", "text": "Seis funciones del panel ya se pueden aplicar al proyecto actual: recorte, curva de velocidad, fundido de transición, preajuste de easing, fotogramas clave y atenuación de música. Elige un clip, pulsa Aplicar y 'Deshacer esta aplicación' lo deshace. Las otras 72 se marcan como demostración." },
      { "kind": "fixed", "text": "Corregida la lectura de capítulos al compartir en la Comunidad y la lista al importar un film de la Comunidad." },
      { "kind": "fixed", "text": "Corregido el CLI empaquetado que quedaba en una versión anterior; los lanzamientos comprueban que asar, archivos sin empaquetar, CLI e interfaz coincidan." }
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
