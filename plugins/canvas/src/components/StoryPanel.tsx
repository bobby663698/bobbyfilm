import { type Edge } from '@xyflow/react';
import { Clapperboard, MessageSquare, Workflow, X } from 'lucide-react';
import { useLanguage } from 'bobbyfilm/editor/react';
import { withinCanvasLimits, type CanvasDoc } from '../lib/canvas';
import type { CanvasTemplate } from '../lib/canvas-templates';
import { fromFlow, type Board, type BoardNode } from './board';
import { ShotList } from './ShotList';
import { WorkflowPanel } from './WorkflowPanel';
import styles from './StoryPanel.module.css';

export type CanvasMode = 'free' | 'story' | 'workflow';

interface Props {
  mode: CanvasMode;
  setMode: (mode: CanvasMode) => void;
  projectId: string;
  nodes: BoardNode[];
  edges: Edge[];
  board: Board;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  chat?: { open: boolean; toggle: () => void };
  shown: boolean;
  show: (doc: CanvasDoc, select?: ReadonlySet<string>) => void;
  clearSpot: (w: number, h: number) => { x: number; y: number };
  templates: CanvasTemplate[];
  loadTemplates: () => void;
  layTemplate: (template: CanvasTemplate, at: { x: number; y: number }) => Promise<void>;
}

export type Studio = Props & {
  say: (zh: string, en: string) => string;
  doc: CanvasDoc;
  selected: ReadonlySet<string>;
  commit: (next: CanvasDoc, selected?: ReadonlySet<string>) => boolean;
};

/** One live board for both views. Edits go through its undo stack, persistence and conflict handling. */
export function StoryPanel(props: Props) {
  const { mode, setMode, board, chat, nodes, edges, show, shown } = props;
  const chinese = useLanguage().startsWith('zh');
  const say = (zh: string, en: string) => chinese ? zh : en;
  if (!shown || mode === 'free' || board.readOnly) return null;
  const story = mode === 'story';
  const doc = fromFlow(nodes, edges);
  const selected = new Set(nodes.filter(n => n.selected).map(n => n.id));
  const commit: Studio['commit'] = (next, selection = selected) => {
    if (!withinCanvasLimits(next)) {
      props.onError(say('已超出画布容量，请在新画布上操作。', 'Canvas limit reached. Try a new board.'));
      return false;
    }
    board.willChange();
    show(next, selection);
    return true;
  };
  const studio = { ...props, say, doc, selected, commit };
  const title = story ? say('分镜顺序', 'Shot sequence') : say('AI 工作流', 'AI workflow');
  return (
    <aside className={styles.panel + ' nowheel nodrag nopan'} data-canvas-panel={mode} aria-label={title}
      onKeyDown={event => {
        if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement)) {
          event.stopPropagation(); setMode('free');
        }
      }}>
      <header>
        {story ? <Clapperboard size={16} /> : <Workflow size={16} />}
        <strong>{title}</strong>
        {chat && <button type="button" title={say('和 AI 讨论画布', 'Discuss the board with AI')}
          onClick={() => { if (!chat.open) chat.toggle(); }}><MessageSquare size={14} />{say('对话', 'Chat')}</button>}
        <button type="button" aria-label={say('关闭面板', 'Close panel')} onClick={() => setMode('free')}><X size={16} /></button>
      </header>
      {story ? <ShotList {...studio} /> : <WorkflowPanel {...studio} />}
    </aside>
  );
}
