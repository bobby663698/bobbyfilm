/** Kept together so editing the inspector cannot leave a stage tooltip untranslated. */
interface PenWords {
  draw: string; edit: string; undo: string; cancel: string; finish: string;
  hint: string; invalid: string; limit: string;
}
export const penWords: Record<'zh-CN' | 'en' | 'es' | 'ja' | 'ko', PenWords> = {
  'zh-CN': {
    draw:'钢笔蒙版', edit:'编辑顶点', undo:'撤回一步', cancel:'取消', finish:'闭合并应用',
    hint:'在画面上点出至少三个顶点。拖动可调整，点起点可闭合。', invalid:'请移开重叠或相交的边。', limit:'顶点数已达上限。',
  },
  en: {
    draw:'Pen mask', edit:'Edit points', undo:'Undo step', cancel:'Cancel', finish:'Close and apply',
    hint:'Place at least three points on the picture. Drag to adjust, click the first to close.', invalid:'Move overlapping or crossing edges apart.', limit:'Point limit reached.',
  },
  es: {
    draw:'Máscara con pluma', edit:'Editar puntos', undo:'Deshacer', cancel:'Cancelar', finish:'Cerrar y aplicar',
    hint:'Marca tres puntos o más en la imagen. Arrástralos para ajustar y pulsa el primero para cerrar.', invalid:'Separa los bordes cruzados o superpuestos.', limit:'Límite de puntos alcanzado.',
  },
  ja: {
    draw:'ペンマスク', edit:'頂点を編集', undo:'元に戻す', cancel:'キャンセル', finish:'閉じて適用',
    hint:'画面に頂点を3つ以上置き、ドラッグして調整します。始点をクリックすると閉じます。', invalid:'辺の重なりや交差を解消してください。', limit:'頂点数が上限に達しました。',
  },
  ko: {
    draw:'펜 마스크', edit:'꼭짓점 편집', undo:'실행 취소', cancel:'취소', finish:'닫고 적용',
    hint:'화면에 점을 세 개 이상 찍고 드래그해 조정하세요. 첫 점을 클릭하면 닫힙니다.', invalid:'겹치거나 교차한 선을 조정하세요.', limit:'꼭짓점 한도에 도달했습니다.',
  },
};
