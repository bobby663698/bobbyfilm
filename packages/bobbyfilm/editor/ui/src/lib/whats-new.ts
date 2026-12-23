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
  "version": "2.0.0",
  "date": "2026-12-24",
  "notes": {
    "zh-CN": [
      { "kind": "improved", "text": "结构清理版：五个 TypeScript 工程的类型检查全部清零（原 135 处报错），并删掉 22 个已无人使用的旧界面文件。用法和界面不变，底子更干净、以后加功能更稳。" },
      { "kind": "fixed", "text": "补齐导出类型声明与事件类型，修掉 7 处过时注释类型，自动发版与本地打包校验保持一致。" }
    ],
    "en": [
      { "kind": "improved", "text": "Structural cleanup release: all five TypeScript projects now pass type checking with zero errors (135 cleared), and 22 unused legacy interface files were removed. Nothing changes in how you use the app; the foundation is cleaner for future features." },
      { "kind": "fixed", "text": "Completed missing export and event type declarations and corrected seven outdated annotation types; automatic release and local package verification stay in sync." }
    ],
    "ja": [
      { "kind": "improved", "text": "構造整理版：5 つの TypeScript プロジェクトすべてで型チェックがエラーゼロになり（従来 135 件）、使われなくなった古い画面ファイル 22 件を削除しました。使い方や画面は変わりません。" },
      { "kind": "fixed", "text": "抜けていたエクスポート・イベント型定義を補い、古い型注釈 7 箇所を修正しました。" }
    ],
    "ko": [
      { "kind": "improved", "text": "구조 정리 버전: 5개 TypeScript 프로젝트의 타입 검사 오류를 모두 없앴고(기존 135건) 더 이상 쓰이지 않는 옛 화면 파일 22개를 삭제했습니다. 사용법과 화면은 그대로입니다." },
      { "kind": "fixed", "text": "빠져 있던 내보내기·이벤트 타입 선언을 보완하고 낡은 타입 주석 7곳을 바로잡았습니다." }
    ],
    "es": [
      { "kind": "improved", "text": "Versión de limpieza estructural: los cinco proyectos TypeScript pasan la comprobación de tipos sin errores (135 corregidos) y se eliminaron 22 archivos de interfaz antiguos sin uso. El uso y la apariencia no cambian." },
      { "kind": "fixed", "text": "Se completaron declaraciones de tipos de exportación y eventos y se corrigieron siete anotaciones obsoletas." }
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
