/**
 * What a startup failure says when the window would otherwise just be black: a short title, what happened, and the
 * one fix the person can do (a fresh install of the release that has the fix). Five languages, as the rest of the
 * desktop's notices; English is the fallback for any language not listed here.
 */
export const START_FAILED_WORDS = {
  en: ['Could not start', 'BobbyFilm stopped while opening. The installed copy has code that does not match itself; this is not caused by your projects.', 'Install the latest release (Settings → About, or a fresh download) and try again. If it keeps happening, send the report below with a black-screen diagnosis.'],
  'zh-CN': ['启动失败', 'BobbyFilm 在打开时停止了。当前安装版本内部代码不匹配，与你的项目文件无关。', '请安装最新版本（设置 → 关于，或重新下载）后重试。若仍出现，请把下方报告连同黑屏诊断一起发回。'],
  es: ['No se pudo iniciar', 'BobbyFilm se detuvo al abrirse. La copia instalada tiene código que no concuerda consigo misma; no es culpa de tus proyectos.', 'Instala la última versión (Ajustes → Acerca de, o una descarga nueva) y vuelve a intentarlo. Si sigue pasando, envía el informe de abajo con un diagnóstico de pantalla negra.'],
  ja: ['起動できませんでした', 'BobbyFilm は開く途中で停止しました。インストール済みのコードに不整合があり、プロジェクトが原因ではありません。', '最新版をインストールして（設定 → バージョン情報、または再ダウンロード）再度お試しください。続く場合は、下のレポートを黒画面の診断結果とともに送ってください。'],
  ko: ['시작할 수 없어요', 'BobbyFilm이 여는 중에 멈췄어요. 설치된 코드가 서로 맞지 않으며, 프로젝트 때문이 아닙니다.', '최신 버전을 설치한 뒤(설정 → 정보 또는 새로 다운로드) 다시 시도하세요. 계속되면 아래 보고서를 검은 화면 진단 결과와 함께 보내주세요.'],
};
