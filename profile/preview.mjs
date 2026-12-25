// Shows README.md in light and dark, as wide as GitHub shows it on a computer and on a phone.
// Run "npm run preview" and open the link.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = 4173;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

async function page() {
  const readme = await read('../README.md');
  const computer = readme.replace(/<source[^>]*>/g, '');
  // The light phone card and its width are in the <source> line that only asks for a small screen.
  const phone = readme.replace(/<source media="\(max-width: \d+px\)" (srcset="[^"]+" width="[^"]+")>.*?<img src="[^"]+" width="[^"]+"/g, (_, card) => `<img ${card.replace('srcset', 'src')}`).replace(/<source[^>]*>/g, '');
  const both = mode => [computer, phone].map((html, i) => `<section class="${mode} ${i ? 'phone' : ''}"><h2>${mode}, ${i ? 'phone' : 'computer'}</h2><article>${html.replaceAll('-light.svg', `-${mode}.svg`)}</article></section>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Profile preview</title><style>
body{margin:0;display:flex;flex-wrap:wrap;font:16px/1.5 system-ui,sans-serif}
section{flex:1 1 896px;box-sizing:border-box;padding:24px 24px 48px}
.light{background:#fff;color:#1f2328}
.dark{background:#0d1117;color:#f0f6fc}
h2{max-width:846px;margin:0 auto 12px;font-size:16px;text-transform:capitalize}
article{max-width:846px;margin:auto}
.phone{flex-basis:356px}
.phone h2,.phone article{max-width:308px}
img{max-width:100%}
</style>${both('light')}${both('dark')}</html>`;
}

createServer(async (req, res) => {
  const card = req.url.match(/^\/profile\/(cards\/[\w-]+\.svg)$/)?.[1];
  if (!card && req.url !== '/') return res.writeHead(404).end();
  try {
    const body = card ? await read(card) : await page();
    // Cards get the same rules GitHub sends with them, so a card that works here works there.
    res.writeHead(200, {
      'cache-control': 'no-store',
      ...(card
        ? { 'content-type': 'image/svg+xml', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }
        : { 'content-type': 'text/html; charset=utf-8' }),
    }).end(body);
  } catch (error) {
    res.writeHead(500).end(error.message);
  }
}).listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));
