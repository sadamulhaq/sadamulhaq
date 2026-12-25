// Shows README.md in light and dark, as wide as GitHub shows it. Run "npm run preview" and open the link.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = 4173;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

async function page() {
  const readme = (await read('../README.md')).replace(/<source[^>]*>/g, '');
  const panel = (mode, html) => `<section class="${mode}"><h2>${mode}</h2><article>${html}</article></section>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Profile preview</title><style>
body{margin:0;display:flex;flex-wrap:wrap;font:16px/1.5 system-ui,sans-serif}
section{flex:1 1 896px;box-sizing:border-box;padding:24px 24px 48px}
.light{background:#fff;color:#1f2328}
.dark{background:#0d1117;color:#f0f6fc}
h2{max-width:846px;margin:0 auto 12px;font-size:16px;text-transform:capitalize}
article{max-width:846px;margin:auto}
img{max-width:100%}
</style>${panel('light', readme)}${panel('dark', readme.replaceAll('-light.svg', '-dark.svg'))}</html>`;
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
