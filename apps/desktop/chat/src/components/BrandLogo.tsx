'use client';

import mark from '../../../shell/brand.svg';

export function BrandLogo({ size = 18, className }: { size?: number; className?: string }) {
  return <img alt="BobbyFilm" width={size} height={size} src={mark} draggable={false}
    className={`block shrink-0 ${className ?? ''}`.trim()} />;
}
