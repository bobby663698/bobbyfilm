import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { refreshCommunity } from '@/lib/community-live';
import { useCommunitySync } from '@/lib/community-sync';

const words: Record<string, [string,string,string,string,string]> = {
  'zh-CN':['刷新','刷新中','上次成功同步','尚未同步','离线'],
  en:['Refresh','Refreshing','Last successful sync','Not synced yet','Offline'],
  es:['Actualizar','Actualizando','Última sincronización','Sin sincronizar','Sin conexión'],
  ja:['更新','更新中','前回の同期','未同期','オフライン'],
  ko:['새로고침','새로고침 중','마지막 동기화','동기화 전','오프라인'],
};

/** Only an explicit click requests work here. The window owns its one automatic watcher. */
export function CommunitySyncButton() {
  const lang = useLanguage();
  const [refresh, checking, last, never, offline] = words[lang] ?? words.en;
  const sync = useCommunitySync();
  const [busy,setBusy] = React.useState(false);
  const stamp = sync.lastSuccessAt ? new Date(sync.lastSuccessAt) : null;
  const title = stamp ? last + ' · ' + stamp.toLocaleString(lang) : never;
  const label = busy ? checking : refresh;
  const full = [label, sync.error && offline, title].filter(Boolean).join(' · ');
  return (
    <button type="button" data-community-refresh="" data-community-state={busy ? 'busy' : sync.error ? 'offline' : stamp ? 'ok' : 'waiting'}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
      onClick={() => { setBusy(true); void refreshCommunity().finally(() => setBusy(false)); }}
      aria-busy={busy} title={full} aria-label={full} disabled={busy}>
      <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : undefined}/>
      <span className="hidden md:inline">{label}</span>
      {sync.error && <span className="text-[var(--warn)]">{offline}</span>}
      {stamp && !busy && <time data-community-success={sync.lastSuccessAt} className="hidden tabular-nums lg:inline"
        dateTime={stamp.toISOString()}>{stamp.toLocaleTimeString(lang,{hour12:false})}</time>}
    </button>
  );
}
