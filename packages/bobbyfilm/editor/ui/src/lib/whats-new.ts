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
  "version": "1.8.0",
  "date": "2026-12-22",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "A built-in capability panel exposes dozens of local, deterministic editing decisions - trims, keyframes, colour, audio, captions, multicam, masks and tracking - usable from the film plugin without a model or a network."
      },
      {
        "kind": "new",
        "text": "Assist work now keeps a handoff: task id, base revision, gaps and next steps travel with a draft so an interrupted run can be picked up without losing confirmed decisions."
      },
      {
        "kind": "improved",
        "text": "Multiple edit candidates can be drafted, partially reworked and delivered together, with locked tracks skipped and confirmed items batched into one handoff."
      },
      {
        "kind": "improved",
        "text": "Version snapshots, saved views and per-task isolation keep projects, clients and preferences separate; switching projects no longer mixes edits."
      },
      {
        "kind": "fixed",
        "text": "Caption timing is labelled as estimated when it is not measured, and J/L cut and retime decisions no longer claim precision they did not verify."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "内置能力面板开放数十项本地确定性剪辑判定——精剪、关键帧、调色、音频、字幕、多机位、遮罩与跟踪——在影片插件里即可调用，不用模型、不联网。"
      },
      {
        "kind": "new",
        "text": "辅助创作现在会保留交接信息：任务号、基线版本、缺口和下一步随草稿一起走，中断后能接着做，已确认的决定不会丢。"
      },
      {
        "kind": "improved",
        "text": "可以一次生成多个剪辑候选、只返修不满意的部分、把确认项一起交付；锁定的轨道自动跳过。"
      },
      {
        "kind": "improved",
        "text": "版本快照、保存的视图和任务隔离把项目、客户与偏好分开；切换项目不再串改。"
      },
      {
        "kind": "fixed",
        "text": "字幕估时在没有实测时明确标为估算；J/L 剪辑和变速判定不再冒充实测精度。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "内蔵の機能パネルで、数十種類のローカルで決定的な編集判定（トリム、キーフレーム、色彩、音声、字幕、マルチカム、マスク、トラッキング）をモデルやネットワークなしで film プラグインから呼び出せます。"
      },
      {
        "kind": "new",
        "text": "アシスト作業に引き継ぎ情報が残るようになりました。タスクID、基準リビジョン、未解決点、次の手順がドラフトに同行し、中断後も確認済みの決定を失わずに再開できます。"
      },
      {
        "kind": "improved",
        "text": "複数の編集案を作成し、気になる部分だけ作り直し、確定した項目をまとめて納品できます。ロック済みトラックは自動的にスキップされます。"
      },
      {
        "kind": "improved",
        "text": "バージョンスナップショット、保存済みビュー、タスク単位の分離により、プロジェクト・顧客・設定が分けて管理され、切り替えても編集が混ざりません。"
      },
      {
        "kind": "fixed",
        "text": "字幕のタイミングは実測でない場合に推定と明記され、J/Lカットやリタイムの判定が検証していない精度を主張しなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "내장 기능 패널에서 수십 가지 로컬 결정적 편집 판단(트림, 키프레임, 색상, 오디오, 자막, 멀티캠, 마스크, 트래킹)을 모델이나 네트워크 없이 film 플러그인에서 호출할 수 있습니다."
      },
      {
        "kind": "new",
        "text": "어시스트 작업에 인계 정보가 남도록 개선했습니다. 작업 ID, 기준 리비전, 미해결 항목, 다음 단계가 초안과 함께 이동해 중단 후에도 확정된 결정을 잃지 않고 이어갈 수 있습니다."
      },
      {
        "kind": "improved",
        "text": "여러 편집 안을 한 번에 초안으로 만들고, 원하는 부분만 재작업하며, 확정 항목을 한꺼번에 인계할 수 있습니다. 잠긴 트랙은 자동으로 건너뜁니다."
      },
      {
        "kind": "improved",
        "text": "버전 스냅샷, 저장된 보기, 작업 단위 격리로 프로젝트·고객·설정이 분리되어 프로젝트를 바꿔도 편집이 섞이지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "자막 타이밍은 실측이 아닐 때 추정으로 명시되며, J/L 컷과 리타임 판단이 검증하지 않은 정확도를 주장하지 않습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Un panel de capacidades integrado expone decenas de decisiones de edición locales y deterministas: recortes, fotogramas clave, color, audio, subtítulos, multicámara, máscaras y seguimiento, utilizables desde el complemento de película sin modelo ni red."
      },
      {
        "kind": "new",
        "text": "El trabajo asistido conserva ahora un traspaso: el id de tarea, la revisión base, las lagunas y los siguientes pasos viajan con el borrador, para reanudar una tarea interrumpida sin perder decisiones confirmadas."
      },
      {
        "kind": "improved",
        "text": "Se pueden redactar varias propuestas de edición, rehacer solo la parte que no convence y entregar juntas las opciones confirmadas; las pistas bloqueadas se omiten automáticamente."
      },
      {
        "kind": "improved",
        "text": "Las instantáneas de versión, las vistas guardadas y el aislamiento por tarea mantienen separados proyectos, clientes y preferencias; cambiar de proyecto ya no mezcla las ediciones."
      },
      {
        "kind": "fixed",
        "text": "El tiempo de los subtítulos se marca como estimado cuando no es medido, y las decisiones de corte J/L y de reajuste ya no afirman una precisión que no verificaron."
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
