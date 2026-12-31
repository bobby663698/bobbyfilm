// @ts-check
/** Local, bounded color grammar. Match every word. Never infer a number or execute arbitrary operations. */
const names = new Map([
  ['亮度','brightness'],['明るさ','brightness'],['밝기','brightness'],['brightness','brightness'],['brillo','brightness'],
  ['对比度','contrast'],['コントラスト','contrast'],['대비','contrast'],['contrast','contrast'],['contraste','contrast'],
  ['饱和度','saturate'],['彩度','saturate'],['채도','saturate'],['saturation','saturate'],['saturación','saturate'],['saturacion','saturate'],
]);
const prefixes = [
  ['current-clip', /^(?:当前片段|这个片段|本片段|当前镜头|current clip\b|este clip\b|現在のクリップ|현재 클립)/u],
  ['single', /^(?:这条视频|当前视频|本条视频|单条视频|这条|单条|this film\b|this video\b|este vídeo\b|この動画|이 동영상)/u],
  ['selected', /^(?:选中的视频|选中的影片|所选视频|选中视频|已选视频|选中多条|选中|selected films\b|selected videos\b|vídeos seleccionados\b|選択した動画|선택한 동영상)/u],
  ['batch', /^(?:整批视频|全部视频|所有视频|整批|全批|全部|所有|全选|all films\b|all videos\b|whole batch\b|todos los vídeos\b|全動画|전체 동영상)/u],
];
const up = new Set(['+','提高','增加','调高','上调','加','提升','增强','加大','提亮','increase','raise','boost','brighten','subir','aumentar','上げる','높이기']);
const number = '([1-9][0-9]?)%?';
const field = '('+[...names.keys()].join('|')+')';
const direction = '(提高|增加|调高|上调|加|提升|增强|加大|降低|减少|调低|下调|减|减小|减弱)';
const signed = new RegExp('^'+field+'([+-])'+number+'$','u');
const chinese = new RegExp('^'+field+direction+number+'$','u');
const reverse = new RegExp('^'+direction+field+number+'$','u');
const enEs = /^(increase|raise|boost|decrease|lower|reduce|subir|aumentar|bajar|reducir) (?:the |el |la )?(brightness|contrast|saturation|brillo|contraste|saturación|saturacion) (?:by |en |un |en un )?([1-9][0-9]?)%?$/u;
const jpKr = /^(明るさ|コントラスト|彩度|밝기|대비|채도)を?([1-9][0-9]?)%?(上げる|下げる|높이기|낮추기)$/u;
/** @param {string} part */
function adjustment(part) {
  const tight=part.replaceAll(' ','');
  const direct=signed.exec(tight)??chinese.exec(tight);
  if(direct)return {key:names.get(direct[1]),verb:direct[2],n:Number(direct[3])};
  const backwards=reverse.exec(tight)??enEs.exec(part);
  if(backwards)return {key:names.get(backwards[2]),verb:backwards[1],n:Number(backwards[3])};
  const suffix=jpKr.exec(tight);
  if(suffix)return {key:names.get(suffix[1]),verb:suffix[3],n:Number(suffix[2])};
  const simple=/^(提亮|调亮|调暗|压暗)([1-9][0-9]?)%?$/u.exec(tight)
    ?? /^(brighten|darken) (?:by )?([1-9][0-9]?)%?$/u.exec(part);
  if(simple)return {key:'brightness',verb:simple[1]==='调亮'?'提亮':simple[1],n:Number(simple[2])};
  return null;
}

/** @param {unknown} text @param {string} scope */
export function parseColorCommand(text,scope) {
  if(typeof text!=='string'||text.length>240||/[\x00-\x1f]/u.test(text))return null;
  let body=text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ').replace(/[。.!]$/u,'').trim();
  if(/\d\s+\d/u.test(body))return null;
  body=body.replace(/^(?:请|please |por favor )/u,'').replace(/^(?:把|将|给)/u,'').trim();
  for(const [label,pattern] of /** @type {[string,RegExp][]} */(prefixes)){
    const match=pattern.exec(body);
    if(!match)continue;
    if(scope!==label)return null;
    body=body.slice(match[0].length).trim().replace(/^(?:的|都|:|,|を|의)/u,'').trim();
    break;
  }
  const parts=body.split(/\s*(?:,|、|;|并且|并|和(?!度)|以及|&|\band\b|\by\b)\s*/u);
  if(parts.length>3)return null;
  /** @type {Record<string,number>} */
  const values={brightness:0,contrast:0,saturate:0};
  for(const part of parts){
    const change=adjustment(part);
    if(!change?.key||change.n>50||values[change.key]!==0)return null;
    values[change.key]=up.has(change.verb)?change.n:-change.n;
  }
  return values;
}
