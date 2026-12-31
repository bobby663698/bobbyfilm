import type { Language } from '@/i18n';

export type RefineScope = 'current-clip' | 'single' | 'selected' | 'batch';
type Words = Record<RefineScope | 'label' | 'scope' | 'example' | 'seconds' | 'invalid' | 'ambiguous' | 'count' | 'timing' | 'summary' | 'reviewTitle', string>;

export const commandWords: Record<Language, Words> = {
  'zh-CN': {
    label:'一句话调色',scope:'修改范围',example:'亮度提高10%，饱和度降低5%',seconds:'工程时间（秒）',
    'current-clip':'当前片段',single:'单条视频',selected:'勾选的视频',batch:'整批视频',
    invalid:'请检查范围，只调整亮度、对比度或饱和度，幅度为 1–50% 的整数。',
    ambiguous:'此处有重叠片段或缺少时长，未修改。',timing:'请指定一个项目及有效的工程时间。',
    count:'输入要修改的项目数 {n}',summary:'相对原始画面',reviewTitle:'按批注调色',
  },
  en: {
    label:'Color instruction',scope:'Scope',example:'Increase brightness by 10% and lower saturation by 5%',seconds:'Timeline time (s)',
    'current-clip':'Current clip',single:'One film',selected:'Selected films',batch:'Whole batch',
    invalid:'Check the scope. Use only brightness, contrast or saturation and whole numbers from 1 to 50%.',
    ambiguous:'Overlapping clips or unknown duration. Nothing changed.',timing:'Select one film and a valid timeline time.',
    count:'Enter the number of films to edit ({n})',summary:'Relative to the original',reviewTitle:'Adjust color from a note',
  },
  es: {
    label:'Instrucción de color',scope:'Alcance',example:'Subir brillo 10% y bajar saturación 5%',seconds:'Tiempo en la línea (s)',
    'current-clip':'Clip actual',single:'Un vídeo',selected:'Vídeos seleccionados',batch:'Todo el lote',
    invalid:'Revisa el alcance. Solo se admite brillo, contraste o saturación con valores enteros del 1 al 50%.',
    ambiguous:'Hay clips superpuestos o sin duración. Sin cambios.',timing:'Elige un vídeo y un tiempo válido.',
    count:'Indica el número de vídeos que quieres editar ({n})',summary:'Respecto al original',reviewTitle:'Ajustar color según la nota',
  },
  ja: {
    label:'色調整の指示',scope:'対象',example:'明るさを10%上げる、彩度を5%下げる',seconds:'タイムラインの位置（秒）',
    'current-clip':'現在のクリップ',single:'動画1本',selected:'選択した動画',batch:'全動画',
    invalid:'対象を確認し、明るさ・コントラスト・彩度を 1〜50% の整数で指定してください。',
    ambiguous:'クリップが重複しているか、長さが不明です。変更していません。',timing:'動画1本と有効なタイムラインの位置を指定してください。',
    count:'変更する動画の本数 {n} を入力',summary:'元の映像を基準に調整',reviewTitle:'コメントに沿って色調整',
  },
  ko: {
    label:'색상 조정 명령',scope:'대상',example:'밝기 10% 높이기, 채도 5% 낮추기',seconds:'타임라인 위치(초)',
    'current-clip':'현재 클립',single:'동영상 한 개',selected:'선택한 동영상',batch:'전체 동영상',
    invalid:'범위를 확인하세요. 밝기, 대비, 채도만 1~50% 정수로 조정할 수 있습니다.',
    ambiguous:'클립이 겹치거나 길이를 알 수 없습니다. 변경하지 않았습니다.',timing:'동영상 한 개와 유효한 타임라인 위치를 선택하세요.',
    count:'수정할 동영상 수 {n} 입력',summary:'원본 기준',reviewTitle:'검토 메모로 색상 조정',
  },
};
