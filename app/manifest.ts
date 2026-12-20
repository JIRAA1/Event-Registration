import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'ARU Event Pass',
    short_name: 'Event Pass',
    description: 'บัตรกิจกรรมและเครื่องสแกน มหาวิทยาลัยราชภัฏพระนครศรีอยุธยา',
    lang: 'th',
    display: 'standalone',
    scope: '/',
    start_url: '/',
    theme_color: '#77162b',
    background_color: '#f6f7fa',
    icons: [192, 512].map((size) => ({
      src: '/field-' + size + '.png',
      type: 'image/png',
      sizes: size + 'x' + size,
    })),
  };
}
