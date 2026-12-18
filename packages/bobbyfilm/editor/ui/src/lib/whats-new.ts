/**
 * What this release brings, said to the person after an update, in every language Editor speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the "Version packages" pull request), in place of the release before's: the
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
  "version": "1.1.0",
  "date": "2026-12-18",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "An export that stops partway — Editor closed, memory short, or a render process that crashed — keeps the parts it finished. Exporting the film again goes on from there instead of starting over."
      },
      {
        "kind": "improved",
        "text": "A render process that crashes or runs short of memory is tried again, and goes on from the frames it finished."
      },
      {
        "kind": "fixed",
        "text": "Trimming a caption cue trims only that cue's edge; the cues after it keep their words where they are."
      },
      {
        "kind": "fixed",
        "text": "Number fields in the Inspector step from the value shown, negative ones included, and a typed number is applied once."
      },
      {
        "kind": "fixed",
        "text": "Exported movies no longer carry the source file's chapters or title metadata."
      },
      {
        "kind": "improved",
        "text": "A running conversation's snapshot is written off the window's thread, so the window no longer waits for it."
      },
      {
        "kind": "improved",
        "text": "The build tool is updated to Vite 7.3.8, with the fix for its dev server."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "导出中途停下（关闭编辑器、内存不足或渲染进程崩溃）时，已渲染好的片段会保留下来；再次导出会从断点继续，不用从头再来。"
      },
      {
        "kind": "improved",
        "text": "渲染进程崩溃或内存不足时会自动重试，并从已完成的帧接着渲染。"
      },
      {
        "kind": "fixed",
        "text": "修剪字幕时只改动当前字幕自己的入点或出点，后面的字幕不再跟着移动。"
      },
      {
        "kind": "fixed",
        "text": "检查器里的数字输入框从当前显示的数值（包括负数）开始增减，手动输入的数字只会生效一次。"
      },
      {
        "kind": "fixed",
        "text": "导出的视频不再带上源文件的章节和标题等元数据。"
      },
      {
        "kind": "improved",
        "text": "运行中的对话快照改为在窗口线程之外写入，不再卡住界面。"
      },
      {
        "kind": "improved",
        "text": "构建工具升级到 Vite 7.3.8，修复其开发服务器的安全问题。"
      }
    ],
    "ja": [
      {
        "kind": "new",
        "text": "書き出しが途中で止まっても（エディターを閉じた、メモリ不足、レンダープロセスのクラッシュ）、完了した部分は残ります。もう一度書き出すと、最初からではなく続きから再開します。"
      },
      {
        "kind": "improved",
        "text": "レンダープロセスがクラッシュしたりメモリが足りなくなったりしたときは自動で再試行し、完了したフレームから続けます。"
      },
      {
        "kind": "fixed",
        "text": "字幕のトリムはその字幕自身の端だけを動かし、後ろの字幕は動かなくなりました。"
      },
      {
        "kind": "fixed",
        "text": "インスペクターの数値入力は表示中の値（負の数を含む）から増減し、入力した数値は一度だけ反映されます。"
      },
      {
        "kind": "fixed",
        "text": "書き出した動画に元ファイルのチャプターやタイトルなどのメタデータが含まれなくなりました。"
      },
      {
        "kind": "improved",
        "text": "実行中の会話スナップショットはウィンドウのスレッド外で書き込まれ、画面が固まりにくくなりました。"
      },
      {
        "kind": "improved",
        "text": "ビルドツールを Vite 7.3.8 に更新し、開発サーバーのセキュリティ問題を修正しました。"
      }
    ],
    "ko": [
      {
        "kind": "new",
        "text": "내보내기가 중간에 멈춰도(편집기 종료, 메모리 부족, 렌더 프로세스 충돌) 완료된 부분은 유지됩니다. 다시 내보내면 처음부터가 아니라 이어서 진행됩니다."
      },
      {
        "kind": "improved",
        "text": "렌더 프로세스가 충돌하거나 메모리가 부족하면 자동으로 다시 시도하고 완료된 프레임부터 이어서 렌더링합니다."
      },
      {
        "kind": "fixed",
        "text": "자막 트리밍은 해당 자막의 한쪽 끝만 움직이며 뒤의 자막은 더 이상 따라 움직이지 않습니다."
      },
      {
        "kind": "fixed",
        "text": "인스펙터 숫자 입력은 표시된 값(음수 포함)에서 증감하며 입력한 숫자는 한 번만 적용됩니다."
      },
      {
        "kind": "fixed",
        "text": "내보낸 동영상에 원본 파일의 챕터와 제목 등 메타데이터가 더 이상 포함되지 않습니다."
      },
      {
        "kind": "improved",
        "text": "실행 중인 대화 스냅샷이 창 스레드 밖에서 기록되어 화면이 덜 멈춥니다."
      },
      {
        "kind": "improved",
        "text": "빌드 도구를 Vite 7.3.8로 업데이트하여 개발 서버의 보안 문제를 수정했습니다."
      }
    ],
    "es": [
      {
        "kind": "new",
        "text": "Si una exportación se detiene a medias (Editor cerrado, falta de memoria o un proceso de render que falló), se conservan las partes ya terminadas. Al exportar de nuevo continúa desde donde quedó en lugar de empezar de cero."
      },
      {
        "kind": "improved",
        "text": "Un proceso de render que falla o se queda sin memoria se reintenta y sigue desde los fotogramas ya hechos."
      },
      {
        "kind": "fixed",
        "text": "Recortar un subtítulo mueve solo su propio borde; los subtítulos siguientes ya no se desplazan."
      },
      {
        "kind": "fixed",
        "text": "Los campos numéricos del Inspector parten del valor mostrado (incluidos los negativos) y un número escrito se aplica una sola vez."
      },
      {
        "kind": "fixed",
        "text": "Los vídeos exportados ya no incluyen los capítulos ni el título del archivo de origen."
      },
      {
        "kind": "improved",
        "text": "Las instantáneas de una conversación en curso se escriben fuera del hilo de la ventana, sin bloquear la interfaz."
      },
      {
        "kind": "improved",
        "text": "Herramienta de compilación actualizada a Vite 7.3.8, con la corrección de seguridad de su servidor de desarrollo."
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
