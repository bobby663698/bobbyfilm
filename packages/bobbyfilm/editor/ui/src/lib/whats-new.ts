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
  "version": "1.9.1",
  "date": "2026-12-22",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Selecting projects now shows one batch command bar: select all, open, move, add tag, export, duplicate, remove from list, delete, disk usage and clear selection."
      },
      {
        "kind": "new",
        "text": "A toolbox button in the player bar opens all 78 local editing decisions: pick one, fill in its parameters, see the result. No model and no network needed."
      },
      {
        "kind": "improved",
        "text": "A partial volume rework now changes only the requested seconds. Asking to lower 4-6s leaves the rest of a 10s clip at its original level."
      },
      {
        "kind": "fixed",
        "text": "A rolling trim refuses to touch a locked neighbouring clip, and a source shift can no longer select 5-10s from an 8-second file."
      },
      {
        "kind": "fixed",
        "text": "Music ducking keeps the original level when nobody is speaking; a real dip is now drawn only inside speech spans, with lead-in and release."
      },
      {
        "kind": "fixed",
        "text": "Five capability calls that used to fail with invalid input now work, so batch review, applying shots and workspace switching respond correctly."
      },
      {
        "kind": "fixed",
        "text": "Acceptance checks no longer call a missing file real or call mismatched results consistent. Unexplained differences now fail instead of passing silently."
      },
      {
        "kind": "improved",
        "text": "Version previews can be placed on a work drive instead of the system disk, refuse to start when space is low, and fall back safely if that drive fails."
      },
      {
        "kind": "improved",
        "text": "The launch 'project playable' time now measures a real drawn first frame, not just the page toolbar appearing."
      },
      {
        "kind": "fixed",
        "text": "The standalone command-line component now matches the app version; previously the desktop showed 1.8 while the CLI beside it was still 1.7."
      },
      {
        "kind": "improved",
        "text": "A product-level review relabels the 90 delivered items by what a person can actually do with each, instead of treating underlying code as a finished feature."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "项目页勾选后出现批量命令栏：全选、打开、移动至、加标签、导出、复制、移出列表、删除、磁盘占用和取消选择。"
      },
      {
        "kind": "new",
        "text": "播放器栏新增工具箱按钮，打开即可看到全部 78 项本地剪辑判定：选一项、填参数、看结果，不用模型、不联网。"
      },
      {
        "kind": "improved",
        "text": "局部音量返修现在只改指定的几秒：把 4–6 秒调轻，10 秒片段的其余部分保持原音量。"
      },
      {
        "kind": "fixed",
        "text": "滚动修剪不再改动相邻锁定片段；8 秒素材也不会再算出 5–10 秒的选段。"
      },
      {
        "kind": "fixed",
        "text": "没人说话时音乐闪避保持原音量；只有讲话区间才会真正压低音乐，并带渐入渐出。"
      },
      {
        "kind": "fixed",
        "text": "修复五个传参错误的能力调用，批量审片、应用补画面和工作区切换现在都能正常返回。"
      },
      {
        "kind": "fixed",
        "text": "验收不再把不存在的文件当成真实文件，也不再把不一致的结果判为一致；未说明的差异现在直接失败。"
      },
      {
        "kind": "improved",
        "text": "历史版本预览可改放到工作盘、空间不足时提前拒绝、盘出问题时安全回退，不再挤占系统盘。"
      },
      {
        "kind": "improved",
        "text": "启动的“工程可播放”时间改为测量真实画出的首帧，不再用页面标题栏出现冒充。"
      },
      {
        "kind": "fixed",
        "text": "独立命令行组件与桌面版本统一：此前桌面显示 1.8，旁边的命令行仍是 1.7。"
      },
      {
        "kind": "improved",
        "text": "产品级复核把已交付的 90 项按用户实际能用做什么重新分档，不再把底层代码当成做完的功能。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "プロジェクトを選択すると一括コマンドバーが表示されます。全選択、開く、移動、タグ追加、書き出し、複製、リストから削除、削除、ディスク使用量、選択解除。"
      },
      {
        "kind": "new",
        "text": "プレーヤーバーにツールボックスボタンを追加。78件のローカル編集判定を一覧から選び、パラメータを入れて結果を確認できます。モデルやネットワークは不要です。"
      },
      {
        "kind": "improved",
        "text": "音量の部分修正が指定した秒数だけを変更するようになりました。4〜6秒を下げても10秒クリップの他の部分は元の音量のままです。"
      },
      {
        "kind": "fixed",
        "text": "ロールトリムが隣のロック済みクリップを変更しなくなり、8秒の素材から5〜10秒を選ぶこともできなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "誰も話していない時は音楽のダッキングが元の音量を保ち、発話区間だけをフェード付きで実際に下げるようになりました。"
      },
      {
        "kind": "fixed",
        "text": "引数が正しく渡らなかった5つの機能呼び出しを修正し、一括レビュー・補足適用・ワークスペース切替が正しく応答します。"
      },
      {
        "kind": "fixed",
        "text": "受入検査が存在しないファイルを実在としたり、不一致な結果を一致と見なしたりしなくなりました。説明のない差分は失敗となる。"
      },
      {
        "kind": "improved",
        "text": "バージョンプレビューを作業ドライブに置けるようになり、空き不足なら事前拒否、ドライブ障害時は安全にフォールバックします。"
      },
      {
        "kind": "improved",
        "text": "起動時の「プロジェクト再生可能」時間を、ツールバーの表示ではなく実際に描画された最初のフレームで計測するようになりました。"
      },
      {
        "kind": "fixed",
        "text": "独立コマンドライン部品のバージョンをアプリと統一しました。以前はデスクトップが1.8なのにCLIは1.7でした。"
      },
      {
        "kind": "improved",
        "text": "製品レベルの再評価で、納品済み90項目を利用者が実際に何できるかで再分類し、下地コードを完成機能と見なさなくなりました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "프로젝트를 선택하면 일괄 명령 모음이 나타납니다. 전체 선택, 열기, 이동, 태그 추가, 내보내기, 복제, 목록에서 제거, 삭제, 디스크 사용량, 선택 해제."
      },
      {
        "kind": "new",
        "text": "플레이어 바에 도구 상자 버튼을 추가했습니다. 78개의 로컬 편집 판단을 골라 매개변수를 채우고 결과를 확인할 수 있습니다. 모델이나 네트워크가 필요 없습니다."
      },
      {
        "kind": "improved",
        "text": "볼륨 부분 재작업이 요청한 초만 바꾸도록 개선했습니다. 4~6초를 낮춰도 10초 클립의 나머지는 원래 볼륨을 유지합니다."
      },
      {
        "kind": "fixed",
        "text": "롤 트림이 인접한 잠긴 클립을 바꾸지 않으며, 8초 소스에서 5~10초를 선택할 수 없습니다."
      },
      {
        "kind": "fixed",
        "text": "아무도 말하지 않을 때 음악 더킹이 원래 볼륨을 유지하고, 발화 구간에서만 페이드 인·아웃으로 실제로 낮춥니다."
      },
      {
        "kind": "fixed",
        "text": "인자가 잘못 전달되던 다섯 기능 호출을 수정해 일괄 검토, 보완 적용, 작업 공간 전환이 정상 응답합니다."
      },
      {
        "kind": "fixed",
        "text": "인수 테스트가 없는 파일을 실제 파일로, 불일치 결과를 일치로 판정하지 않습니다. 설명 없는 차이는 이제 실패합니다."
      },
      {
        "kind": "improved",
        "text": "버전 미리보기를 작업 드라이브에 둘 수 있고, 공간이 부족하면 미리 거부하며, 드라이브 문제 시 안전하게 대체합니다."
      },
      {
        "kind": "improved",
        "text": "시작 시 '프로젝트 재생 가능' 시간을 툴바 표시가 아닌 실제 그려진 첫 프레임으로 측정합니다."
      },
      {
        "kind": "fixed",
        "text": "독립 명령줄 구성 요소의 버전을 앱과 맞췄습니다. 이전에는 데스크톱이 1.8인데 CLI는 1.7이었습니다."
      },
      {
        "kind": "improved",
        "text": "제품 수준 재검토로 인도된 90개 항목을 사용자가 실제로 할 수 있는 일로 다시 분류했습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Al seleccionar proyectos aparece una barra de comandos por lotes: seleccionar todo, abrir, mover, añadir etiqueta, exportar, duplicar, quitar de la lista, eliminar, uso en disco y deseleccionar."
      },
      {
        "kind": "new",
        "text": "Un botón de caja de herramientas en la barra del reproductor abre las 78 decisiones de edición locales: elige una, rellena sus parámetros y mira el resultado. Sin modelo ni red."
      },
      {
        "kind": "improved",
        "text": "Una reelaboración parcial de volumen ahora cambia solo los segundos pedidos: bajar 4-6s deja el resto de un clip de 10s en su nivel original."
      },
      {
        "kind": "fixed",
        "text": "Un recorte rodante ya no toca un clip vecino bloqueado, y un archivo de 8s ya no puede producir una selección de 5-10s."
      },
      {
        "kind": "fixed",
        "text": "El ducking musical mantiene el nivel original cuando nadie habla; la bajada real solo se dibuja dentro de los tramos de voz, con entrada y salida suaves."
      },
      {
        "kind": "fixed",
        "text": "Cinco llamadas que fallaban por argumentos incorrectos ahora funcionan: la revisión por lotes, aplicar planos y cambiar de espacio de trabajo responden bien."
      },
      {
        "kind": "fixed",
        "text": "La verificación ya no considera real un archivo inexistente ni coherentes resultados distintos. Las diferencias sin explicar ahora fallan."
      },
      {
        "kind": "improved",
        "text": "Las vistas previas de versión pueden ir a una unidad de trabajo, se rechazan con poco espacio y vuelven de forma segura si la unidad falla."
      },
      {
        "kind": "improved",
        "text": "El tiempo de inicio 'proyecto reproducible' mide ahora un primer fotograma dibujado de verdad, no solo la aparición de la barra."
      },
      {
        "kind": "fixed",
        "text": "El componente de línea de comandos independiente coincide con la versión de la app; antes el escritorio mostraba 1.8 y la CLI seguía en 1.7."
      },
      {
        "kind": "improved",
        "text": "Una revisión a nivel de producto reclasifica las 90 entregas por lo que una persona puede hacer realmente, en vez de tratar el código interno como una función terminada."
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
