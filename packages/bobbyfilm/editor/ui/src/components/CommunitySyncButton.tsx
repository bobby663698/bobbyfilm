import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { refreshCommunity } from '@/lib/community-live';
import { seenFilms, useCommunitySync } from '@/lib/community-sync';
import { seenExamples } from '@/lib/project-sources';
import { openExample } from '@/lib/plugins-window';
import { ContextMenu } from './ContextMenu';

const words: Record<string, [string,string,string,string,string]> = {
  'zh-CN':['刷新','刷新中','公开目录上次成功同步','公开目录尚未同步','公开目录离线'],
  en:['Refresh','Refreshing','Last public catalog sync','Public catalog not synced yet','Public catalog offline'],
  es:['Actualizar','Actualizando','Última sincronización del catálogo','Catálogo sin sincronizar','Catálogo sin conexión'],
  ja:['更新','更新中','公開カタログの前回の同期','公開カタログ未同期','公開カタログはオフライン'],
  ko:['새로고침','새로고침 중','공개 카탈로그 마지막 동기화','공개 카탈로그 동기화 전','공개 카탈로그 오프라인'],
};

const alerts: Record<string, [string, string, string, string]> = {
  'zh-CN': ['发现 {n} 个新作品', '全部标为已读', '公开目录缓存 · 自动重试', '公开目录限流 · 稍后重试'],
  en: ['{n} new films', 'Mark all as read', 'Showing cache · retrying automatically', 'Rate limited · retrying later'],
  es: ['{n} obras nuevas', 'Marcar todo como leído', 'Caché · reintento automático', 'Límite de solicitudes · se reintentará'],
  ja: ['新着作品 {n} 件', 'すべて既読にする', 'キャッシュを表示 · 自動再試行', 'リクエスト制限 · 後で再試行'],
  ko: ['새 작품 {n}개', '모두 읽음으로 표시', '캐시 표시 · 자동 재시도', '요청 제한 · 나중에 재시도'],
};

/** Only an explicit click requests work here. The window owns its one automatic watcher. */
export function CommunitySyncButton() {
  const lang = useLanguage();
  const [refresh, checking, last, never, offline] = words[lang] ?? words.en;
  const sync = useCommunitySync();
  const [busy,setBusy] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [newFilms, markRead, cached, limited] = alerts[lang] ?? alerts.en;
  const ids = sync.unseenFilms ?? [];
  const notice = newFilms.replace('{n}', String(ids.length));
  const titles = new Map((menu ? seenExamples() ?? [] : []).map(film => [film.id, film.title]));
  const stamp = sync.lastSuccessAt ? new Date(sync.lastSuccessAt) : null;
  const title = stamp ? last + ' · ' + stamp.toLocaleString(lang) : never;
  const label = busy ? checking : refresh;
  const issue = sync.error === 'rate-limited' ? limited : sync.error && (stamp ? cached : offline);
  const full = [label, issue, title].filter(Boolean).join(' · ');
  return (
    <>
    {ids.length > 0 && <button type="button" className="inline-flex shrink-0 items-center rounded-full bg-[var(--bg-hover)] px-2 py-1 text-[11px] font-medium text-[var(--text)]"
      data-community-new={ids.length} aria-live="polite" aria-haspopup="menu" aria-expanded={Boolean(menu)} title={notice}
      onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}>
      <span className="hidden lg:inline">{notice}</span><span className="lg:hidden">+{ids.length}</span>
    </button>}
    {menu && ids.length > 0 && <ContextMenu {...menu} align="end" onClose={() => setMenu(null)}
      items={[...ids.map(id => ({ id, label: titles.get(id) ?? id, note: '@' + id.split('.')[0], onSelect: () => { seenFilms(id); openExample(id); } })),
        { id: 'divider', separator: true }, { id: 'mark', label: markRead, onSelect: () => seenFilms() }]} />}
    <button type="button" data-community-refresh="" data-community-state={busy ? 'busy' : sync.error ? 'offline' : stamp ? 'ok' : 'waiting'}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
      onClick={() => { setBusy(true); void refreshCommunity().finally(() => setBusy(false)); }}
      aria-busy={busy} title={full} aria-label={full} disabled={busy}>
      <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : undefined}/>
      <span className="hidden md:inline">{label}</span>
      {issue && <span className="min-w-0 truncate text-[var(--warn)]">{issue}</span>}
      {stamp && !busy && <time data-community-success={sync.lastSuccessAt} className="hidden tabular-nums lg:inline"
        dateTime={stamp.toISOString()}>{stamp.toDateString() === new Date().toDateString()
          ? stamp.toLocaleTimeString(lang,{hour12:false}) : stamp.toLocaleDateString(lang)}</time>}
    </button>
    </>
  );
}
