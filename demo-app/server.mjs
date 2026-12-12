// Tiny static server for the demo shop. Usage: node demo-app/server.mjs [port]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('./index.html', import.meta.url)));
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(port, () => console.log(`Acme Shop demo on http://localhost:${port}`));
