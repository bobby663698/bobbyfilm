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
  "version": "1.9.9",
  "date": "2026-12-23",
  "notes": {
    "zh-CN": [
      { "kind": "new", "text": "功能面板现在有 12 项能「应用到当前工程」：新增画面调色、蒙版路径、曲线采样、空间路径、运动模糊、音量压缩；选片段点应用即改影片，点「撤销这次应用」可退回。其余 66 项明确标为「仅判定演示」。" },
      { "kind": "fixed", "text": "修复自动发版流水线写错仓库名的问题，GitHub 上的自动构建与发布现在能正常触发。" }
    ],
    "en": [
      { "kind": "new", "text": "Twelve capabilities in the feature panel can now be applied to the current film: added color adjust, mask path, curve sampling, spatial path, motion blur and volume dynamics on top of the original six. Pick a clip, press Apply, and 'Undo this apply' takes it back. The other 66 are clearly marked as decision-only demos." },
      { "kind": "fixed", "text": "Fixed the CI workflows pointing at the wrong repository name; automatic builds and releases now trigger on this repository." }
    ],
    "ja": [
      { "kind": "new", "text": "機能パネルで「現在のプロジェクトに適用」できる項目が 12 に増えました。新たに画面調色、マスクパス、カーブサンプリング、空間パス、モーションブラー、音量圧縮に対応し、「この適用を取り消す」で戻せます。他 66 項目は判定のみです。" },
      { "kind": "fixed", "text": "自動リリース用ワークフローのリポジトリ指定ミスを修正し、自動ビルドと公開が正しく起動します。" }
    ],
    "ko": [
      { "kind": "new", "text": "기능 패널에서 \"현재 프로젝트에 적용\"할 수 있는 항목이 12개로 늘었습니다. 화면 색보정, 마스크 경로, 커브 샘플링, 공간 경로, 모션 블러, 음압 압축이 추가되었고 '이 적용 되돌리기'로 되돌릴 수 있습니다. 나머지 66개는 판정 전용입니다." },
      { "kind": "fixed", "text": "자동 배포 워크플로우의 저장소 이름 오류를 수정해 자동 빌드와 배포가 정상 실행됩니다." }
    ],
    "es": [
      { "kind": "new", "text": "Doce funciones del panel ya se pueden aplicar al proyecto actual: se añaden ajuste de color, ruta de máscara, muestreo de curva, ruta espacial, desenfoque de movimiento y compresión de volumen. Pulsa 'Deshacer esta aplicación' para volver. Las otras 66 se marcan como demostración." },
      { "kind": "fixed", "text": "Corregido el nombre de repositorio en los flujos de publicación automática; las compilaciones y lanzamientos ya se activan correctamente." }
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
