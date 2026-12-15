/**
 * What quitting asks while Editor is busy (an export rendering, or a work being sent to the Community, either of which
 * quitting would stop; a share goes on when Editor next starts, community-share.mjs resumeShares): its message, its
 * detail, and its two buttons, by the app's language.
 */
export const QUIT_BUSY_WORDS = {
  en: ['BobbyFilm is still working', 'An export or a share to the Community is running. Quitting now stops an export, which will have to start again; a share goes on the next time BobbyFilm opens.', 'Quit Anyway', 'Keep Working', 'Quit BobbyFilm?', 'BobbyFilm could not check whether an export or share is still running. Quitting will stop any active task.'],
  'zh-CN': ['BobbyFilm 还在工作', '正在导出，或正在发布到社区。现在退出，导出会中断，之后要重新开始；发布会在下次打开 BobbyFilm 时接着传。', '仍然退出', '继续工作', '退出 BobbyFilm？', '暂时无法确认是否仍有导出或分享任务。如果有，退出会中断任务。'],
  es: ['BobbyFilm sigue trabajando', 'Hay una exportación o una publicación en la Comunidad en curso. Si sales ahora, la exportación se detendrá y tendrá que empezar de nuevo; la publicación seguirá la próxima vez que abras BobbyFilm.', 'Salir de todos modos', 'Seguir trabajando', '¿Salir de BobbyFilm?', 'No se ha podido comprobar si hay una exportación o publicación en curso. Al salir se interrumpirá cualquier tarea activa.'],
  ja: ['BobbyFilm はまだ作業中です', '書き出しか、コミュニティへの公開が進行中です。いま終了すると書き出しは止まり、やり直しになります。公開は次に BobbyFilm を開いたときに続きから進みます。', '終了する', '作業を続ける', 'BobbyFilm を終了しますか？', '書き出しや共有が続いているか確認できませんでした。終了すると進行中の作業は中断されます。'],
  ko: ['BobbyFilm이 아직 작업 중이에요', '내보내기나 커뮤니티 게시가 진행 중이에요. 지금 종료하면 내보내기는 멈추고 처음부터 다시 해야 해요. 게시는 다음에 BobbyFilm을 열 때 이어서 진행돼요.', '그래도 종료', '계속 작업', 'BobbyFilm을 종료할까요?', '내보내기 또는 공유가 진행 중인지 확인하지 못했습니다. 종료하면 진행 중인 작업이 중단됩니다.'],
};
