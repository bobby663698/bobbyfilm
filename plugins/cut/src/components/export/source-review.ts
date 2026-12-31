import type { Film, TimelineBlock } from '@bobbyfilm/film/page';
// Shared labels for the compact source review rail and the note handoff.
export const reviewText = {
  'zh-CN': ['智能审剪','成片记录','检查原片','正在检查','当前项目没有视频素材','导入视频','需复核','建议保留','未检出疑点','查看原段','跳过这段试听','保留原片','未核对口播文字','字幕时间仅供定位','只作提示，不自动剪除','无法分析原片','正在检查其他视频，请稍后重试','转到返修','返回审片','检查结果','片段含保护内容','暂不分析字幕','不支持该视频预览格式','范围','请先确认或取消预览','画面信号不代表确认拿了杂物','当前工程已变，请重新打开','选择原片','回到时间线','无法定位到唯一片段','同名字幕有多份，未自动采用','只显示需复核','全部'],
  en: ['Source review','Exports','Check source','Checking','No video in this project','Import video','Check','Keep','No issues flagged','Play in context','Preview without this part','Keep original','Speech not checked','Caption times are approximate','Suggestions only. No cuts applied.','Could not analyze source','Another check is running. Try again shortly.','Edit from note','Back to review','Results','Includes protected content','Ignore subtitles','Preview unavailable for this format','Range','Confirm or discard the preview first','Motion alone cannot identify an object.','Project changed. Reopen review.','Choose source','Go to timeline','No unique clip match','Multiple subtitles found. None selected.','Only flagged','All'],
  es: ['Revisar fuente','Exportaciones','Analizar vídeo','Analizando','No hay vídeos en el proyecto','Importar vídeo','Revisar','Conservar','Sin alertas','Reproducir en contexto','Probar sin este tramo','Conservar original','Voz sin verificar','Tiempos de subtítulos aproximados','Solo sugerencias. No se aplican cortes.','No se pudo analizar','Hay otro análisis en curso. Vuelve a intentarlo.','Editar desde la nota','Volver','Resultados','Incluye contenido protegido','Omitir subtítulos','Formato no compatible','Intervalo','Confirma o descarta la vista previa','El movimiento no identifica objetos.','El proyecto cambió. Vuelve a abrirlo.','Elegir vídeo','Ir a la línea de tiempo','No hay un único clip','Hay varios subtítulos. No se ha elegido ninguno.','Solo alertas','Todo'],
  ja: ['素材チェック','書き出し履歴','素材を分析','分析中','動画素材がありません','動画を追加','要確認','残す','指摘なし','前後を再生','この部分を飛ばして試聴','元の映像を保持','発話内容は未確認','字幕の時刻は目安です','自動でカットしません','分析できませんでした','別の分析が進行中です','メモから修正','確認に戻る','結果','保護対象と重複','字幕を使わない','この形式はプレビューできません','範囲','プレビューを確定または破棄してください','動きだけで物体は識別できません','変更されました。もう一度開いてください','素材を選択','タイムラインへ','対象を特定できません','同名字幕が複数あります。未選択です','要確認のみ','すべて'],
  ko: ['원본 검토','내보내기 기록','원본 분석','분석 중','동영상이 없습니다','동영상 추가','확인 필요','유지','감지된 항목 없음','앞뒤 재생','이 구간 건너뛰기','원본 유지','발화 내용 미확인','자막 시간은 근사치입니다','자동으로 자르지 않습니다','분석할 수 없음','다른 분석이 진행 중입니다','메모로 수정','검토로 돌아가기','결과','보호 구간 포함','자막 제외','미리 보기 미지원 형식','범위','미리 보기를 확정하거나 취소하세요','움직임만으로 물건을 판별할 수 없습니다','변경되었습니다. 다시 열어 주세요','원본 선택','타임라인으로 이동','단일 클립을 찾을 수 없습니다','동일한 이름의 자막이 여러 개입니다. 선택 안 함','확인 필요만','전체'],
};
const kinds = 'slate burst number restart repeat near motion object detail gap opening question closing opinion silence claim contrast emphasis'.split(' ');
const descriptions = {
  en: 'Start cue|Opening sound|Number correction|Retake|Repeated phrase|Similar sound|Sudden movement|Possible object handling|Product detail|Quiet gap|Opening|Question|Ending|Qualifier|Speech gap|Product claim|Comparison|Emphasis',
  es: 'Señal de inicio|Sonido inicial|Corrección de cifra|Repetición|Frase repetida|Sonido parecido|Movimiento brusco|Posible manipulación de objetos|Detalle|Pausa|Inicio|Pregunta|Cierre|Matiz|Silencio|Afirmación|Comparación|Énfasis',
  ja: '開始の合図|冒頭の音|数字の訂正|言い直し|繰り返し|似た音|急な動き|物を扱う動作の候補|商品詳細|小音量|冒頭|質問|結び|限定表現|発話の間|商品説明|比較|強調',
  ko: '촬영 구호|첫 소리|숫자 정정|다시 말하기|구절 반복|유사 발음|갑작스런 움직임|물건을 꺼내는 동작 가능성|상품 세부 정보|조용한 구간|도입|질문|마무리|한정 표현|말 사이 공백|상품 설명|비교|강조',
};
export function reviewKind(lang: keyof typeof reviewText, kind: string, label: string) {
  return lang === 'zh-CN' ? label : descriptions[lang].split('|')[kinds.indexOf(kind)] ?? reviewText[lang][6];
}
export type ReviewPoint = {
  start: number; end: number; state: 'review' | 'protect'; kind: string; label: string;
  signal: string; quote?: string; detail?: string; overlap?: string[];
};
export function clock(t: number) {
  const ms=Math.round(t*1000);
  return String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0');
}
export function protectedPoint(point:ReviewPoint, items:ReviewPoint[]) {
  return point.state==='protect' || !!point.overlap?.length ||
    items.some(i=>i.state==='protect' && i.end>point.start && i.start<point.end);
}


/** A source time alone cannot identify a film layer after trims or repeated uses. */
export type SourceLocation = {
  projectId:string; rev:string; src:string; clipId:string; sourceMs:number; atMs:number;
};
export type LocateReview = (id:string, ms:number, source?:SourceLocation)=>boolean | void;
export function sourceLocation(projectId:string, rev:string, film:Film|null, src:string, seconds:number):SourceLocation|null {
  if(!film || !rev || !src || !Number.isFinite(seconds) || seconds<0)return null;
  const hits=film.tracks.filter(t=>!t.hidden).flatMap(t=>t.clips).filter(c=>
    !c.disabled && !c.sound && c.src===src && (c.time?.[0]??0)<=seconds && seconds<(c.time?.[1]??Infinity));
  if(hits.length!==1)return null;
  const clip=hits[0];
  if(!clip.id || clip.reverse || (clip.speed??1)!==1 ||
    Object.keys(clip.attrs??{}).some(k=>/speed|ramp|reverse/i.test(k)))return null;
  const atMs=Math.round(((clip.at??0)+seconds-(clip.time?.[0]??0))*1000);
  return {projectId,rev,src,clipId:clip.id,sourceMs:Math.round(seconds*1000),atMs};
}

/** Verify the displayed timeline, too. A late async read must never target the first
 * overlapping block or the nearest neighbour of a clip that's already gone. */
export function reviewBlockAt<T extends Pick<TimelineBlock,'kind'|'clipId'|'src'|'off'|'disabled'|'reverse'|'speed'|'startMs'|'endMs'|'inMs'>>(
  blocks:readonly T[], ms:number, projectId:string, rev:string|null, source?:SourceLocation,
):T|null {
  if(!Number.isSafeInteger(ms)||ms<0)return null;
  const visible=blocks.filter(b=>!b.off&&!b.disabled&&b.startMs<=ms&&ms<b.endMs);
  if(!source) return visible.length===1?visible[0]:null;
  if(!rev || source.rev!==rev || source.projectId!==projectId || source.atMs!==ms)return null;
  const hits=visible.filter(b=>b.kind==='video' && b.clipId===source.clipId && b.src===source.src &&
    !b.reverse && (b.speed??1)===1 && Math.abs((b.inMs??0)+ms-b.startMs-source.sourceMs)<=1);
  return hits.length===1?hits[0]:null;
}
