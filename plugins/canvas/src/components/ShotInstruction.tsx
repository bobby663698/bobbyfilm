import React from 'react';
import { Check, Sparkles } from 'lucide-react';
import { agentWriteStream, writingModel } from 'bobbyfilm/editor';
import { localShotChange, readShotChange, type ShotChange, type ShotKind } from '../lib/shot-change';
import type { Studio } from './StoryPanel';
import s from './StoryPanel.module.css';

type Props = Pick<Studio, 'say' | 'onError' | 'projectId'> & {
  kinds: ShotKind[];
  names: string[];
  apply: (edit: ShotChange) => void;
};

/** Remounted if the referenced cut changes. Nothing here can submit a media job. */
export function ShotInstruction({ kinds, names, apply, say, onError, projectId }: Props) {
  const [text, setText] = React.useState('');
  const [preview, setPreview] = React.useState<ShotChange | null>(null);
  const [busy, setBusy] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => controller.current?.abort(), []);
  const local = localShotChange(text, kinds);
  const proposal = local ?? preview;
  const interpret = async () => {
    if (local || !text.trim() || controller.current) return;
    const model = writingModel.selection();
    if (model === null) { onError(say('请连接写作模型，或输入下方示例格式的指令。', 'Connect a writing model or follow the examples for local commands.')); return; }
    const stop = new AbortController();
    controller.current = stop;
    setBusy(true);
    try {
      const { text: result } = await agentWriteStream(projectId,
        'Translate one editing request to a single strict JSON object, no prose. Numbered slots are 1-based, types: ' +
        JSON.stringify(kinds) + '. Use only "image" or "video" slots. Allowed responses: {"op":"swap","a":2,"b":4}, ' +
        '{"op":"move","a":2,"b":4} or {"op":"replace","shot":3,"prompt":"new visual description in the user’s language"}. ' +
        'Return null for unsupported actions, ambiguous or multiple requests. Never change unmentioned shots. Request: ' + JSON.stringify(text),
        [], model, [], () => {}, stop.signal);
      if (stop.signal.aborted) return;
      let parsed: unknown;
      try { parsed = JSON.parse(result.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '')); }
      catch { parsed = null; }
      const edit = readShotChange(parsed, kinds);
      if (edit) setPreview(edit);
      else onError(say('未识别有效的单步指令。请检查镜头编号，每次只修改一处。', 'No valid change. Check the shot numbers and request one edit at a time.'));
    } catch (e) { if (!stop.signal.aborted) onError(e instanceof Error ? e.message : String(e)); }
    finally { controller.current = null; setBusy(false); }
  };
  const describe = (number: number) => '#' + number + ' ' + names[number - 1];
  return <details>
    <summary>{say('用一句话改分镜', 'Edit shots with words')}</summary>
    <div className={s.stack}>
      <p>{say('本地支持「交换第二镜和第四镜」「把第3镜移到第1镜」「第三镜换成产品近景」。按列表编号修改画面。', 'Local examples: “Swap shots 2 and 4”, “Move shot 3 to 1”, “Replace shot 3 with a close-up”. Use visual shot numbers.')}</p>
      <textarea rows={2} data-story-instruction disabled={busy} value={text} maxLength={800}
        placeholder={say('输入修改要求…', 'Describe one change…')} onChange={e => { setText(e.target.value); setPreview(null); }} />
      {proposal ? <>
        <p className={s.warning} data-story-proposal>{proposal.op === 'replace'
          ? describe(proposal.shot) + ' → ' + proposal.prompt
          : describe(proposal.a) + (proposal.op === 'move' ? ' → ' : ' ↔ ') + describe(proposal.b)}</p>
        {proposal.op === 'replace' && <p>{say('新建待生成节点，保留原素材。图片可能接为参考，生成前请核对。不会自动运行或改写时间线。', 'Creates a pending generation step and keeps the original. Check any reference image before running. No automatic generation or timeline changes.')}</p>}
        <button className={s.secondary} data-story-apply onClick={() => apply(proposal)}><Check size={14} />{say('应用到画布', 'Apply to board')}</button>
      </> : text.trim() && <>
        <p>{say('本地无法识别。可将这条指令和每镜类型交给写作模型理解，可能产生费用，不发送素材。', 'No local match. Send this instruction and shot types to your writing model to interpret. No media is sent. Charges may apply.')}</p>
        {busy ? <button className={s.secondary} onClick={() => controller.current?.abort()}>{say('取消', 'Cancel')}</button> :
          <button className={s.secondary} onClick={() => void interpret()}><Sparkles size={14} />{say('请 AI 理解指令', 'Interpret with AI')}</button>}
      </>}
    </div>
  </details>;
}
