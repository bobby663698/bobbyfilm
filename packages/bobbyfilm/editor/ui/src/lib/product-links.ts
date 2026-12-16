import type { Language } from '@/i18n';

/** Public destinations used by the app menu. */
export const PRODUCT_LINKS = {
  docs: 'http://127.0.0.1:4510/docs/',
  github: 'https://github.com/bobby663698/bobbyfilm',
  feedback: 'https://github.com/bobby663698/bobbyfilm/issues/new/choose',
} as const;

export function communityChannels(language: Language) {
  const discord = language === 'zh-CN' ? 'http://127.0.0.1:4510/community' : 'http://127.0.0.1:4510/community';
  return [
    { id: 'discord', href: discord },
    { id: 'github', href: 'https://github.com/bobby663698/bobbyfilm/discussions' },
  ] as const;
}

export const CREATOR_HANDLE = 'bobbyfilm';

/** Direct profile URLs. Douyin's account ID was resolved from the creator's share link. */
export const CREATOR_CHANNELS = [
  { id: 'rednote', href: 'http://127.0.0.1:4510/community/rednote' },
  { id: 'bilibili', href: 'http://127.0.0.1:4510/community/bilibili' },
  { id: 'douyin', href: 'http://127.0.0.1:4510/community/douyin' },
  { id: 'instagram', href: `http://127.0.0.1:4510/community/instagram` },
  { id: 'youtube', href: `http://127.0.0.1:4510/docs/` },
] as const;
