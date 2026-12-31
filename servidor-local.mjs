// Site + CRM no computador, com banco local. Uso: CRM_SENHA=... node servidor-local.mjs
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
process.env.CRM_BANCO_LOCAL ||= 'memory://';
const { default: api } = await import('./api/index.js');
const raiz = import.meta.dirname, porta = +process.env.PORT || 5510;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (/^\/(api|oauth)\/|^\/mcp$|^\/\.well-known\/oauth-/.test(p)) {
    if (p.endsWith('oauth-protected-resource/mcp')) req.url = '/.well-known/oauth-protected-resource';
    return api(req, res);
  }
  let f = path.join(raiz, p);
  try {
    if (!f.startsWith(raiz) || /node_modules|[\\/]\./.test(f.slice(raiz.length))) throw 0;
    if (statSync(f).isDirectory()) f = path.join(f, 'index.html');
    const { size } = statSync(f), m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const h = { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    const a = m ? +m[1] : 0, b = m?.[2] ? +m[2] : size - 1;
    res.writeHead(m ? 206 : 200, { ...h, 'Content-Length': b - a + 1, ...(m && { 'Content-Range': `bytes ${a}-${b}/${size}` }) });
    createReadStream(f, { start: a, end: b }).pipe(res);
  } catch { res.writeHead(404).end('404'); }
}).listen(porta, () => console.log('http://localhost:' + porta));
