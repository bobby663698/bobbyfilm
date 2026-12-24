/**
 * P05 phase-1: find a clip inside a project by what was said or what a person labelled, without an internal cache
 * key and without a model. The route searches every index registered for the project and returns two independent
 * groups: lines that were said (speech) and pictures a person confirmed (picture). An evenly sampled still stays a
 * sample; it is searchable only after a human label, and never becomes a detected cut. This panel is read-only:
 * double-clicking a hit opens the source for inspection; nothing is written to the timeline from here.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { answerQueryOf, mergeFindAnswer, type FindAnswer, type FindQuery } from '@/lib/asset-find-query';

type Hit = {
  assetId: string;
  rel?: string;
  sourceMs: number[];
  text?: string;
  proof?: string;
  manual?: string;
  boundaryKind?: string;
  itemId?: string;
  itemRelation?: string;
  kind: 'speech' | 'picture';
};

type Answer = {
  query: string;
  appliedTerms: string[];
  speech: Hit[];
  picture: Hit[];
  total: { speech: number; picture: number };
  offset: number;
  limit: number;
  indexed: number;
};

const WORDS: Record<string, Record<string, string>> = {
  zh: { title: '分析与查找', hint: '在这部影片里，按台词或人工标签找片段；不需要填缓存键。', search: '输入台词或画面描述，例如「包扣」「拉链」', find: '查找', searching: '查找中…', speech: '台词提到', picture: '画面拍到', none: '没有找到。可换关键词，或先给素材打标签。', terms: '实际使用的条件', extra: '其它条件', labelled: '人工标注', sample: '等距抽样', cut: '切点', noProof: '待确认', indexed: '已索引 {n} 项', source: '来源', at: '时间', open: '打开原片', more: '加载更多', onlyLocal: '仅本机', emptyQuery: '先输入要找的内容。', failed: '查找失败：{e}', noProject: '先打开一个影片项目。', label: '标签', qualityTitle: '画面质量检查', qualityBtn: '检查画质', qualityScanned: '已检查 {n} 个素材，发现 {k} 处提示。', qualityNone: '还没有已索引的素材，先分析几个文件。', qualityNote: '模糊、过曝、抖动只是提示；代理图不代表最终清晰度，有意运动请保留。', dupTitle: '重复与重录检查', dupBtn: '扫描重复', dupExact: '完全相同', dupSimilar: '画面相似', dupRerecord: '同句重录', dupNote: '只作推荐，不会删除文件或替你选定版本。', dupScanned: '已检查 {n} 份素材', dupMissing: '缺代表帧 {f} 份、缺台词 {t} 份', unchecked: '未检查', scanBusy: '检查中…', close: '关闭' },
  en: { title: 'Analyze and find', hint: 'Find a clip in this film by what was said or by a person’s label; no cache key needed.', search: 'A line or a picture, e.g. clasp, zipper', find: 'Find', searching: 'Searching…', speech: 'Said in words', picture: 'Seen in picture', none: 'Nothing found. Try another word, or label a clip first.', terms: 'Terms actually used', extra: 'Other terms', labelled: 'Human label', sample: 'Even sample', cut: 'Cut', noProof: 'Unconfirmed', indexed: '{n} indexes', source: 'Source', at: 'Time', open: 'Open source', more: 'Load more', onlyLocal: 'On this computer only', emptyQuery: 'Type what to look for first.', failed: 'Search failed: {e}', noProject: 'Open a film project first.', label: 'Label', qualityTitle: 'Picture quality check', qualityBtn: 'Check quality', qualityScanned: 'Checked {n} assets, {k} hints.', qualityNone: 'No indexed assets yet; analyse a few files first.', qualityNote: 'Blur, overexposure and shake are only hints; a proxy still is not the final sharpness, keep intentional motion.', dupTitle: 'Duplicate and re-record check', dupBtn: 'Scan duplicates', dupExact: 'Identical', dupSimilar: 'Similar picture', dupRerecord: 'Same line re-recorded', dupNote: 'Recommendations only; nothing is deleted and no version is chosen for you.', dupScanned: 'Checked {n} assets', dupMissing: 'missing frames: {f}, missing lines: {t}', unchecked: 'not checked', scanBusy: 'Checking…', close: 'Close' },
  es: { title: 'Analizar y buscar', hint: 'Busca un clip por lo dicho o por una etiqueta; sin clave de caché.', search: 'Una frase o imagen, p. ej. clasp', find: 'Buscar', searching: 'Buscando…', speech: 'Dicho en palabras', picture: 'Visto en imagen', none: 'Sin resultados.', terms: 'Términos usados', extra: 'Otros términos', labelled: 'Etiqueta humana', sample: 'Muestra equidistante', cut: 'Corte', noProof: 'Sin confirmar', indexed: '{n} índices', source: 'Fuente', at: 'Tiempo', open: 'Abrir original', more: 'Cargar más', onlyLocal: 'Solo en este equipo', emptyQuery: 'Escribe qué buscar primero.', failed: 'Error: {e}', noProject: 'Abre un proyecto primero.', label: 'Etiqueta', qualityTitle: 'Comprobación de calidad', qualityBtn: 'Comprobar calidad', qualityScanned: 'Se comprobaron {n} recursos, {k} avisos.', qualityNone: 'Aún no hay recursos indexados; analiza algunos archivos.', qualityNote: 'Desenfoque, sobreexposición y vibración son solo avisos; conserva el movimiento intencionado.', dupTitle: 'Duplicados y regrabaciones', dupBtn: 'Buscar duplicados', dupExact: 'Idéntico', dupSimilar: 'Imagen similar', dupRerecord: 'Misma frase regrabada', dupNote: 'Solo recomendaciones; no se borra nada ni se elige una versión.', dupScanned: 'Se comprobaron {n} recursos', dupMissing: 'sin fotograma: {f}, sin texto: {t}', unchecked: 'sin comprobar', scanBusy: 'Comprobando…', close: 'Cerrar' },
  ja: { title: '解析と検索', hint: '台词や人のラベルでこの映画のクリップを探します。キャッシュキーは不要です。', search: '台词や映像、例：clasp', find: '検索', searching: '検索中…', speech: '台词で一致', picture: '映像で一致', none: '見つかりませんでした。', terms: '実際に使った語', extra: '他の語', labelled: '人のラベル', sample: '等間隔サンプル', cut: 'カット', noProof: '未確認', indexed: '{n} 件の索引', source: '出典', at: '時間', open: '元を開く', more: 'さらに表示', onlyLocal: 'この端末のみ', emptyQuery: 'まず検索語を入力してください。', failed: '検索失敗：{e}', noProject: '先に映画プロジェクトを開いてください。', label: 'ラベル', qualityTitle: '画質チェック', qualityBtn: '画質を調べる', qualityScanned: '{n} 件を検査、{k} 件の注意。', qualityNone: '索引済みの素材がありません。先にファイルを解析してください。', qualityNote: 'ぼやけ・露出過多・手ぶれは注意喚起です。意図的な動きは残してください。', dupTitle: '重複と再収録', dupBtn: '重複を探す', dupExact: '完全一致', dupSimilar: '類似画像', dupRerecord: '同じセリフの再収録', dupNote: '推奨のみです。ファイルは削除せず、版も選びません。', dupScanned: '{n} 件を検査しました', dupMissing: '代表フレーム不足 {f} 件、台词不足 {t} 件', unchecked: '未検査', scanBusy: '検査中…', close: '閉じる' },
  ko: { title: '분석 및 찾기', hint: '대사나 사람이 붙인 라벨로 이 영상의 클립을 찾습니다. 캐시 키는 필요 없습니다.', search: '대사나 화면, 예: clasp', find: '찾기', searching: '찾는 중…', speech: '대사에서 일치', picture: '화면에서 일치', none: '결과가 없습니다.', terms: '실제 사용한 조건', extra: '기타 조건', labelled: '사람 라벨', sample: '등간격 샘플', cut: '컷', noProof: '미확인', indexed: '색인 {n}개', source: '출처', at: '시간', open: '원본 열기', more: '더 보기', onlyLocal: '이 컴퓨터에서만', emptyQuery: '먼저 검색어를 입력하세요.', failed: '검색 실패: {e}', noProject: '영상 프로젝트를 먼저 여세요.', label: '라벨', qualityTitle: '화질 검사', qualityBtn: '화질 확인', qualityScanned: '{n}개 검사, {k}개 주의.', qualityNone: '색인된 소스가 없습니다. 먼저 파일을 분석하세요.', qualityNote: '흐림·과노출·흔들림은 참고입니다. 의도적인 움직임은 유지하세요.', dupTitle: '중복 및 재녹음', dupBtn: '중복 찾기', dupExact: '완전 동일', dupSimilar: '유사 화면', dupRerecord: '같은 대사 재녹음', dupNote: '권장만 합니다. 파일을 삭제하거나 버전을 정하지 않습니다.', dupScanned: '{n}개 검사함', dupMissing: '대표 프레임 없음 {f}개, 대사 없음 {t}개', unchecked: '미검사', scanBusy: '검사 중…', close: '닫기' },
};

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export function AssetFindPanel({ projectId, onClose }: { projectId: string | null; onClose: () => void }) {
  const language = useLanguage();
  const w = WORDS[language] ?? WORDS.zh;
  const [query, setQuery] = React.useState('');
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [expanded, setExpanded] = React.useState(false);
  const [activeId, setActiveId] = React.useState(projectId ?? '');
  const [scanBusy, setScanBusy] = React.useState(false);
  const [scanResult, setScanResult] = React.useState<{ label: string; lines: string[] } | null>(null);
  const token = React.useRef(0);
  const answerRef = React.useRef<Answer | null>(null);

  const run = React.useCallback(async (offset = 0) => {
    const word = query.trim();
    if (!word) { setError(w.emptyQuery); return; }
    const my = ++token.current;
    setBusy(true); setError('');
    try {
      /* The side page may not carry a projectId (the library spans projects). Fall back to the most recently
         opened project, which is what the person is working in. */
      let id = projectId;
      if (!id) {
        const list = await fetch('/api/projects').then((r) => r.json()).catch(() => ({ projects: [] }));
        id = [...(list.projects ?? [])].sort((a: { openedAt?: number }, b: { openedAt?: number }) => (b.openedAt ?? 0) - (a.openedAt ?? 0))[0]?.id ?? '';
      }
      if (!id) { setError(w.noProject); return; }
      const want: FindQuery = { id, query: word, offset, limit: 50 };
      const p = new URLSearchParams({ query: word, offset: String(offset), limit: '50' });
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/shots/search?${p}`);
      if (!res.ok) throw new Error(`${res.status}`);
      const body = await res.json() as FindAnswer;
      if (my !== token.current) return;
      const merged = mergeFindAnswer(answerRef.current, body, want, want);
      if (!merged) return;
      setActiveId(id);
      answerRef.current = merged as Answer;
      setAnswer(merged as Answer);
    } catch (e) { if (my === token.current) setError(w.failed.replace('{e}', e instanceof Error ? e.message : String(e))); }
    finally { if (my === token.current) setBusy(false); }
  }, [projectId, query, w]);

  const resolveProject = async (): Promise<string> => {
    if (projectId) return projectId;
    const list = await fetch('/api/projects').then((r) => r.json()).catch(() => ({ projects: [] }));
    return [...(list.projects ?? [])].sort((a: { openedAt?: number }, b: { openedAt?: number }) => (b.openedAt ?? 0) - (a.openedAt ?? 0))[0]?.id ?? '';
  };

  const scanDuplicates = async () => {
    setScanBusy(true); setError('');
    try {
      const id = await resolveProject();
      if (!id) { setError(w.noProject); return; }
      setActiveId(id);
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/duplicates`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!res.ok) throw new Error(`${res.status}`);
      const body = await res.json() as { groups: { exact: unknown[]; similar: unknown[]; rerecord: unknown[] }; checked?: number; missing?: { frames: number; transcript: number } };
      const lines: string[] = [];
      const missing = body.missing ?? { frames: 0, transcript: 0 };
      lines.push(`${w.dupScanned.replace('{n}', String(body.checked ?? 0))} · ${w.dupMissing.replace('{f}', String(missing.frames)).replace('{t}', String(missing.transcript))}`);
      lines.push(`${w.dupExact}: ${body.groups.exact.length} · ${w.dupSimilar}: ${body.groups.similar.length}${missing.frames ? ` (${w.unchecked})` : ''} · ${w.dupRerecord}: ${body.groups.rerecord.length}${missing.transcript ? ` (${w.unchecked})` : ''}`);
      lines.push(w.dupNote);
      setScanResult({ label: w.dupTitle, lines });
    } catch (e) { setError(w.failed.replace('{e}', e instanceof Error ? e.message : String(e))); }
    finally { setScanBusy(false); }
  };

  const checkQuality = async () => {
    setScanBusy(true); setError('');
    try {
      const id = await resolveProject();
      if (!id) { setError(w.noProject); return; }
      setActiveId(id);
      /* The route scans the assets already indexed in this project; no model, no network. */
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/quality`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!res.ok) throw new Error(`${res.status}`);
      const body = await res.json() as { checked: boolean; assets: number; findings: { evidence: { detail: string } }[] };
      const lines = body.checked
        ? [w.qualityScanned.replace('{n}', String(body.assets)).replace('{k}', String(body.findings.length)),
           ...body.findings.map((f) => f.evidence.detail), w.qualityNote]
        : [w.qualityNone, w.qualityNote];
      setScanResult({ label: w.qualityTitle, lines });
    } catch (e) { setError(w.failed.replace('{e}', e instanceof Error ? e.message : String(e))); }
    finally { setScanBusy(false); }
  };

  const openSource = (hit: Hit) => {
    /* Read-only inspection: the source is served by the project's own media route. */
    const rel = hit.rel;
    if (!rel) return;
    const url = `/api/projects/${encodeURIComponent(activeId)}/playback?path=${encodeURIComponent(rel)}&t=${fmt(hit.sourceMs[0] ?? 0)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const group = (hits: Hit[], kind: 'speech' | 'picture') => (
    <div className="find-group">
      <div className="find-group-title">{kind === 'speech' ? w.speech : w.picture} · {answer?.total[kind] ?? 0}</div>
      {hits.length === 0 ? <div className="find-none">{w.none}</div> : null}
      {hits.map((h, i) => (
        <div className="find-hit" key={`${h.kind}:${h.assetId}:${h.sourceMs.join('-')}:${i}`} data-find-hit="" data-find-kind={h.kind}>
          <div className="find-hit-head">
            <span className="find-time">{fmt(h.sourceMs[0] ?? 0)}–{fmt(h.sourceMs[1] ?? h.sourceMs[0] ?? 0)}</span>
            {h.kind === 'speech' ? <span className="find-text">{h.text}</span> : <span className="find-text">{h.manual ?? w.noProof}</span>}
          </div>
          <div className="find-hit-meta">
            {h.rel ? <span>{w.source}: {h.rel}</span> : null}
            {h.proof ? <span>{h.proof === 'human-verified' ? w.labelled : h.proof}</span> : null}
            {h.boundaryKind ? <span>{h.boundaryKind === 'sampled' ? w.sample : w.cut}</span> : null}
            {h.itemId ? <span>{h.itemId}{h.itemRelation ? ` · ${h.itemRelation}` : ''}</span> : null}
          </div>
          {h.rel ? <button type="button" className="find-open" onClick={() => openSource(h)}>{w.open}</button> : null}
        </div>
      ))}
    </div>
  );

  return (
    <div className="find-panel" data-find-panel="" role="dialog" aria-label={w.title}>
      <div className="find-head">
        <div><div className="find-title">{w.title}</div><div className="find-hint">{w.hint}{activeId ? ` · ${activeId}` : ''}</div></div>
        <button type="button" className="find-close" onClick={onClose} aria-label={w.close}>×</button>
      </div>
      <div className="find-form">
        <input value={query} onChange={(e) => {
          token.current += 1; answerRef.current = null; setAnswer(null); setError(''); setQuery(e.target.value);
        }} placeholder={w.search}
          onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void run(0); }} data-find-query="" />
        <button type="button" onClick={() => void run(0)} disabled={busy} data-find-run="">{busy ? w.searching : w.find}</button>
      </div>
      {error ? <div className="find-error" data-find-error="">{error}</div> : null}
      {answer ? (
        <div className="find-body" data-find-body="">
          <div className="find-terms">
            <span>{w.terms}:</span>
            {answer.appliedTerms.map((t) => <span className="find-term" key={t}>{t}</span>)}
            <span className="find-indexed">{w.indexed.replace('{n}', String(answer.indexed))} · {w.onlyLocal}</span>
          </div>
          {group(answer.speech, 'speech')}
          {group(answer.picture, 'picture')}
          {(answer.speech.length + answer.picture.length) < (answer.total.speech + answer.total.picture) && answerQueryOf(answer) === query.trim() ? (
            <button type="button" className="find-more" disabled={busy} onClick={() => void run(answer.offset + answer.limit)}>{w.more}</button>
          ) : null}
          <button type="button" className="find-expand" onClick={() => setExpanded(!expanded)}>{w.extra}</button>
          {expanded ? <pre className="find-debug">{JSON.stringify(answer, null, 2)}</pre> : null}
        </div>
      ) : null}
      <div className="find-tools" data-find-tools="">
        <div className="find-tools-title">{w.qualityTitle} · {w.dupTitle}</div>
        <div className="find-tools-row">
          <button type="button" className="find-tool-btn" data-find-quality="" disabled={scanBusy} onClick={() => void checkQuality()}>{scanBusy ? w.scanBusy : w.qualityBtn}</button>
          <button type="button" className="find-tool-btn" data-find-duplicates="" disabled={scanBusy} onClick={() => void scanDuplicates()}>{scanBusy ? w.scanBusy : w.dupBtn}</button>
        </div>
        {scanResult ? (
          <div className="find-scan-result" data-find-scan-result="">
            <div className="find-scan-label">{scanResult.label}</div>
            {scanResult.lines.map((line, i) => <div className="find-scan-line" key={i}>{line}</div>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
