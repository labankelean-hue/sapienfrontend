// Test server: SPA at /, desktop artifacts at /downloads/ — mimics production layout.
const http = require('http');
const fs = require('fs');
const path = require('path');

const SPA = path.resolve(__dirname, '..', '..', 'dist-spa');
const REL = path.resolve(__dirname, '..', 'release');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.exe': 'application/vnd.microsoft.portable-executable', '.AppImage': 'application/octet-stream', '.deb': 'application/vnd.debian.binary-package' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file;
  if (url.pathname.startsWith('/downloads/')) {
    file = path.join(REL, decodeURIComponent(url.pathname.slice('/downloads/'.length)));
  } else {
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    file = path.join(SPA, p);
    if (!fs.existsSync(file) && !path.extname(p)) file = path.join(SPA, 'index.html');
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': data.length });
    res.end(data);
  });
}).listen(8899, () => console.log('test server on http://localhost:8899'));
