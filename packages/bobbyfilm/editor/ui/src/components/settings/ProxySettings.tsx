import React from 'react';
import { useT } from '@/i18n';
import { api, type EditorPrefs } from '@/api';
import { SettingsItem, SettingsSegmented, SettingsSwitch } from './ui';

/**
 * How a project's heavy footage plays (editor/server/proxies.mjs, a Editor service): from a lighter copy made in the
 * background (a proxy), and how tall that copy is. Exports always read the originals. Not in bobbyfilm's Settings: the
 * rows a plugin that plays footage shows on its own settings (the film library's Playback, on Cut's), as
 * `ProxySettingsRows` of `bobbyfilm/editor/ui`.
 */
export function ProxySettingsRows() {
  const t = useT();
  const [prefs, setPrefs] = React.useState<EditorPrefs | null>(null);
  React.useEffect(() => { void api.prefs().then(setPrefs).catch(() => {}); }, []);
  if (!prefs) return null;
  const change = (proxies: Partial<EditorPrefs['proxies']>) => {
    setPrefs({ ...prefs, proxies: { ...prefs.proxies, ...proxies } });
    void api.setPrefs({ proxies }).then(setPrefs).catch(() => {});
  };
  return (
    <>
      <SettingsItem
        title={t('settings.playback.proxies')}
        description={t('settings.playback.proxiesHint')}
        control={<SettingsSwitch checked={prefs.proxies.on} onChange={(on) => change({ on })} label={t('settings.playback.proxies')} />}
      />
      {prefs.proxies.on ? (
        <SettingsItem
          title={t('settings.playback.proxySize')}
          description={t('settings.playback.proxySizeHint')}
          control={(
            <SettingsSegmented<'540' | '720' | '1080'>
              label={t('settings.playback.proxySize')}
              value={String(prefs.proxies.height) as '540' | '720' | '1080'}
              onChange={(v) => change({ height: Number(v) as 540 | 720 | 1080 })}
              options={[{ value: '540', label: '540p' }, { value: '720', label: '720p' }, { value: '1080', label: '1080p' }]}
            />
          )}
        />
      ) : null}
    </>
  );
}
