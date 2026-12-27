// Makes every icon from logo/*.svg. Run `npm run icons` after a change to the logo.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const read = name => readFile(new URL(`../logo/logo-${name}.svg`, import.meta.url), 'utf8');
const out = name => new URL(`../public/${name}`, import.meta.url).pathname;
const [light, dark] = await Promise.all([read('light'), read('dark')]);

for (const [svg, name, size] of [[light, 'icon-192', 192], [light, 'icon-512', 512], [light, 'apple-touch-icon', 180], [dark, 'apple-touch-icon-dark', 180]]) {
  await sharp(Buffer.from(svg), { density: 72 * size / 100 * 2 }).resize(size, size).flatten({ background: '#ebe9e3' }).png().toFile(out(name + '.png'));
}
await writeFile(out('logo-light.svg'), light);
await writeFile(out('logo-dark.svg'), dark);

const inner = svg => svg.replace(/^[^]*?<svg[^>]*>|<\/svg>\s*$/g, '');
await writeFile(out('favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>.d{display:none}@media(prefers-color-scheme:dark){.l{display:none}.d{display:inline}}</style><g class="l">${inner(light)}</g><g class="d">${inner(dark)}</g></svg>\n`);
