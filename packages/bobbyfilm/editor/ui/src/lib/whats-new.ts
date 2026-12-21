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
  "version": "1.7.0",
  "date": "2026-12-21",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Project-wide material search: find shots across every analysed clip by words, captions or manual labels, including Chinese searches that match English dialogue; a small local word list works with no model or network."
      },
      {
        "kind": "new",
        "text": "Quality checks and duplicate scan run locally and deterministically: low light, blur and near-black frames, plus repeated shots, with results registered into the project index as you go."
      },
      {
        "kind": "improved",
        "text": "Review playback shows evidence frames and continuous clips, links related findings and jumps back to the exact timeline position; the report keeps five columns for program checks, watching, listening, your rating and publish approval."
      },
      {
        "kind": "improved",
        "text": "Caption and content findings are checked locally against the transcript, and cancelled analyses never leave stale results in the cache or the search index."
      },
      {
        "kind": "fixed",
        "text": "Packaging now ships the AI memory preference module in unpacked form, so the app starts cleanly after installation."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "全项目找素材：分析过的片段可以按台词、字幕或人工标签跨项目搜，中文也能搜到英文台词；没有模型、不联网时用本地小词表照样能找。"
      },
      {
        "kind": "new",
        "text": "画质检查和重复扫描都在本地确定性地跑：过暗、模糊、近黑帧和重复镜头逐项列出，结果边跑边登记进项目索引。"
      },
      {
        "kind": "improved",
        "text": "审片支持证据帧和连续回放，能把相关发现互相关联，并一键回到时间线的准确位置；报告保留五栏：程序检查、实际观看、实际听音、用户评价、发布授权。"
      },
      {
        "kind": "improved",
        "text": "字幕和内容维度在本地与转录文本对照检查；取消的分析不会再往缓存和检索索引里留过期结果。"
      },
      {
        "kind": "fixed",
        "text": "安装包现在把 AI 记忆偏好模块按 unpacked 形式一并带上，装完能正常启动。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "プロジェクト全体の素材検索：解析済みクリップをセリフ・字幕・手動ラベルで横断検索でき、日本語や中国語の入力で英語のセリフも見つかります。モデルやネットワークがなくてもローカルの小さな語彙で検索できます。"
      },
      {
        "kind": "new",
        "text": "画質チェックと重複スキャンはローカルで決定的に動作し、暗すぎ・ぼけ・ほぼ黒のフレームや似たショットを列挙して、結果を解析と同時にプロジェクト索引へ登録します。"
      },
      {
        "kind": "improved",
        "text": "レビュー再生では証拠フレームと連続再生、関連する指摘の連携、タイムラインの該当位置への復帰ができます。レポートはプログラム検査・実際の視聴・実際の音・評価・公開許可の5列を保ちます。"
      },
      {
        "kind": "improved",
        "text": "字幕と内容の指摘はローカルで文字起こしと照合し、キャンセルした解析の古い結果がキャッシュや検索索引に残りません。"
      },
      {
        "kind": "fixed",
        "text": "AIメモリ設定モジュールをアンパック形式で同梱するようになり、インストール後に正常に起動します。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "프로젝트 전체素材 검색: 분석한 클립을 대사·자막·수동 라벨로 가로지르며 찾고, 한국어·중국어 입력으로 영어 대사도 찾을 수 있습니다. 모델이나 네트워크가 없어도 로컬 소규모 단어 목록으로 검색됩니다."
      },
      {
        "kind": "new",
        "text": "화질 검사와 중복 스캔은 로컬에서 결정적으로 실행되어 너무 어두움·흐림·거의 검은 프레임과 비슷한 샷을 나열하고, 결과를 분석 즉시 프로젝트 색인에 등록합니다."
      },
      {
        "kind": "improved",
        "text": "검토 재생에서 증거 프레임과 연속 재생, 관련 지적의 연결, 타임라인의 정확한 위치로 복귀가 가능합니다. 보고서는 프로그램 검사·실제 시청·실제 청취·평가·게시 승인의 다섯 칸을 유지합니다."
      },
      {
        "kind": "improved",
        "text": "자막과 내용 지적은 로컬에서 전사 결과와 대조하며, 취소한 분석의 낡은 결과가 캐시나 검색 색인에 남지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "AI 기억 설정 모듈을 압축 해제 형태로 함께 포함하여 설치 후 정상적으로 시작됩니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Búsqueda de material en todo el proyecto: encuentra planos en todos los clips analizados por diálogo, subtítulos o etiquetas manuales; las búsquedas en chino o español también encuentran diálogos en inglés. Sin modelo ni red, una lista local de palabras sigue funcionando."
      },
      {
        "kind": "new",
        "text": "Los controles de calidad y la búsqueda de duplicados se ejecutan en local de forma determinista: poca luz, desenfoque, fotogramas casi negros y planos repetidos, registrando los resultados en el índice del proyecto."
      },
      {
        "kind": "improved",
        "text": "La reproducción de revisión muestra fotogramas de evidencia y clips continuos, vincula hallazgos relacionados y vuelve al punto exacto de la línea de tiempo; el informe mantiene cinco columnas: comprobación automática, visionado, escucha, valoración y autorización de publicación."
      },
      {
        "kind": "improved",
        "text": "Los hallazgos de subtítulos y contenido se comprueban en local contra la transcripción, y un análisis cancelado nunca deja resultados obsoletos en la caché ni en el índice de búsqueda."
      },
      {
        "kind": "fixed",
        "text": "El paquete incluye ahora el módulo de preferencias de memoria de IA sin empaquetar, para que la aplicación arranque limpia tras la instalación."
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
