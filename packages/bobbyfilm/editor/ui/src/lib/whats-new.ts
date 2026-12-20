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
  "version": "1.6.0",
  "date": "2026-12-20",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Batch export: pick many projects at once, save the whole list first, close the window and carry on. After a restart waiting and interrupted items continue, finished items are skipped, and a full drive can be switched to another folder."
      },
      {
        "kind": "new",
        "text": "Speech rough cut works on several clips at once: pauses and repeated words are found per clip, retakes of the same sentence are grouped with the last one kept by default, and applied cuts touch only the chosen speech track and its linked, unlocked tracks."
      },
      {
        "kind": "improved",
        "text": "Cuts honour a clip's constant speed and frame-snapped positions, keep a locked track or linked clips protected, and ask before dropping anything."
      },
      {
        "kind": "fixed",
        "text": "Batch export keeps each project's real frame rate instead of falling back to 30 fps, and the export window now reads the chosen drive's free space."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "批量导出：在项目库里一次选多个项目，整批先存盘再排队，关掉窗口也照常导出。重启后等待中和被中断的继续做，做完的自动跳过；盘满可以换输出目录接着来。"
      },
      {
        "kind": "new",
        "text": "口播精剪支持一次选中多个片段：每个片段内找长停顿和重复词，同一句话录了几遍会归成重录组（默认保留最后一遍），并且只剪选中的口播主轨和与它关联且未锁定的轨道，其他轨不动。"
      },
      {
        "kind": "improved",
        "text": "剪切按片段的恒定倍速换算并对齐项目帧，锁定轨和关联轨受保护，应用前会再次核对，应用后可一次撤销。"
      },
      {
        "kind": "fixed",
        "text": "批量导出保留各项目的真实帧率，不再回落到 30 帧；导出窗口也能读到目标盘的剩余空间了。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "まとめて書き出し：プロジェクトを複数選び、リスト全体を先に保存してから順番に書き出します。ウィンドウを閉じても続行し、再起動後は待機中・中断分を再開、完了分はスキップ。容量不足時は別フォルダーに切り替えられます。"
      },
      {
        "kind": "new",
        "text": "発話のラフ編集が複数クリップに対応：クリップごとに長い無音と繰り返し語を見つけ、同じ文の録り直しはグループ化して既定で最後のテイクを残します。選んだ発話トラックとリンクされた未ロックのトラックだけを整えます。"
      },
      {
        "kind": "improved",
        "text": "カットはクリップの一定倍速を換算してプロジェクトのフレームに合わせ、ロックされたトラックやリンクを保護します。適用前に再確認し、1回の取り消しで戻せます。"
      },
      {
        "kind": "fixed",
        "text": "まとめて書き出しで各プロジェクトの実際のフレームレートを保つようになり、書き出し画面が選択先ドライブの空き容量を読めるようになりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "일괄 내보내기: 프로젝트를 한 번에 여러 개 선택하면 목록 전체를 먼저 저장한 뒤 차례로 내보냅니다. 창을 닫아도 계속되고, 재시작하면 대기·중단 항목은 이어서, 완료 항목은 건너뜁니다. 용량이 부족하면 다른 폴더로 바꿔 계속할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "발화 러프 컷이 여러 클립을 지원합니다. 클립마다 긴 멈춤과 반복 단어를 찾고, 같은 문장의 재녹음은 묶어서 기본으로 마지막 테이크를 남깁니다. 선택한 발화 트랙과 연결된 잠금 해제 트랙만 다듬습니다."
      },
      {
        "kind": "improved",
        "text": "컷은 클립의 일정 배속을 환산해 프로젝트 프레임에 맞추고, 잠긴 트랙과 연결을 보호합니다. 적용 전에 다시 확인하며 한 번의 실행 취소로 되돌릴 수 있습니다."
      },
      {
        "kind": "fixed",
        "text": "일괄 내보내기가 각 프로젝트의 실제 프레임레이트를 유지하고, 내보내기 창이 선택한 드라이브의 여유 공간을 읽습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Exportación en lote: elige varios proyectos a la vez, guarda toda la lista primero y se ejecutan en orden. Cerrar la ventana no detiene la exportación; al reiniciar se retoman los pendientes o interrumpidos y se omiten los terminados. Si el disco se llena, puedes cambiar la carpeta de salida."
      },
      {
        "kind": "new",
        "text": "El corte de voz trabaja con varios clips: busca pausas largas y palabras repetidas en cada clip, agrupa las regrabaciones de la misma frase (por defecto conserva la última toma) y solo ajusta la pista de voz elegida y sus pistas vinculadas sin bloquear."
      },
      {
        "kind": "improved",
        "text": "Los cortes respetan la velocidad constante del clip y se alinean al fotograma del proyecto, protegen pistas bloqueadas y vínculos, vuelven a comprobar antes de aplicar y se deshacen con un solo paso."
      },
      {
        "kind": "fixed",
        "text": "La exportación en lote conserva la velocidad de fotogramas real de cada proyecto y la ventana de exportación ya lee el espacio libre de la unidad elegida."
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
