import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  const icon = (size: number) => (['any', 'maskable'] as const).map(purpose => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose }));
  return {
    id: '/',
    name: 'Daily',
    short_name: 'Daily',
    description: 'Build your day from blocks of time.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ebe9e3',
    theme_color: '#ebe9e3',
    icons: [...icon(192), ...icon(512)],
  };
}
