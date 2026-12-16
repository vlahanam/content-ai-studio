import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseInstagramLink } from './public/instagram.js';
import { extractMedia, isInstagramMedia } from './media.mjs';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const maxPage = 6 * 1024 * 1024;
const maxDownload = 300 * 1024 * 1024;
const tokenKey = randomBytes(32);
const maxActiveRequests = 12;
let activeRequests = 0;

const staticFiles = new Map([
  ['/', 'public/index.html'],
  ['/style.css', 'public/style.css'],
  ['/app.js', 'public/app.js'],
  ['/photo-zip.js', 'public/photo-zip.js'],
  ['/fflate.js', 'node_modules/fflate/esm/browser.js'],
  ['/instagram.js', 'public/instagram.js']
]);
const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff'
};
const extensions = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
  ['image/avif', 'avif'], ['image/gif', 'gif'], ['video/mp4', 'mp4'], ['video/webm', 'webm']
]);

function assetPath(path) {
  if (staticFiles.has(path)) return staticFiles.get(path);
  const icon = path.match(/^\/assets\/icons\/(style\.css|Phosphor\.woff2?)$/);
  if (icon) return `node_modules/@phosphor-icons/web/src/regular/${icon[1]}`;
  const font = path.match(/^\/assets\/font\/([4-8]00\.css|files\/be-vietnam-pro-(?:latin|latin-ext|vietnamese)-[4-8]00-normal\.woff2?)$/);
  if (font) return `node_modules/@fontsource/be-vietnam-pro/${font[1]}`;
  return null;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readLimited(stream, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('Response exceeds size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isRedirect = (status) => [301, 302, 303, 307, 308].includes(status);

async function loadPost(initialLink, signal) {
  let link = initialLink;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(link.url, {
      redirect: 'manual',
      headers: { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
      signal
    });

    if (response.ok && link.type !== 'share') {
      return { link, items: extractMedia(await readLimited(response.body, maxPage), link) };
    }

    const destination = response.headers.get('location');
    await response.body?.cancel();
    if (!isRedirect(response.status) || !destination) break;
    const next = parseInstagramLink(new URL(destination, link.url).href);
    if (!next || next.url === link.url) break;
    link = next;
  }

  return { link, items: [] };
}

async function findMedia(initialLink, signal) {
  const { link, items } = await loadPost(initialLink, signal);
  if (items.length || !['p', 'reel', 'tv'].includes(link.type)) return items;
  const response = await fetch(`${link.url}embed/`, {
    redirect: 'error',
    headers: { Accept: 'text/html' },
    signal
  });
  if (response.ok) return extractMedia(await readLimited(response.body, maxPage), link);
  await response.body?.cancel();
  return [];
}

function signature(value) {
  return createHmac('sha256', tokenKey).update(value).digest();
}

function mediaToken(item) {
  const payload = Buffer.from(JSON.stringify({ ...item, expires: Date.now() + 10 * 60_000 })).toString('base64url');
  return `${payload}.${signature(payload).toString('base64url')}`;
}

function verifyMediaToken(value) {
  if (value.length > 8192) return null;
  const parts = value.match(/^([\w-]+)\.([\w-]{43})$/);
  if (!parts) return null;
  const [, payload, supplied] = parts;
  const signed = Buffer.from(supplied, 'base64url');
  if (signed.length !== 32 || !timingSafeEqual(signed, signature(payload))) return null;

  const item = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  return item.expires > Date.now() && isInstagramMedia(item.url) ? item : null;
}

async function lookup(req, res, signal) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    json(res, 415, { error: 'Định dạng yêu cầu không hợp lệ.' });
    return;
  }
  let value;
  try {
    value = JSON.parse(await readLimited(Readable.from(req.iterator({ destroyOnReturn: false })), 4096));
  } catch {
    json(res, 400, { error: 'Không đọc được liên kết Instagram.' });
    return;
  }
  const link = parseInstagramLink(value?.url);
  if (!link) {
    json(res, 400, { error: 'Hãy nhập liên kết Instagram hợp lệ.' });
    return;
  }

  try {
    const items = await findMedia(link, AbortSignal.any([signal, AbortSignal.timeout(13_000)]));
    if (!items.length) {
      json(res, 422, { error: 'Instagram không cung cấp tệp công khai cho liên kết này. Hãy kiểm tra nội dung còn khả dụng.' });
      return;
    }
    json(res, 200, { items: items.map((item) => {
      const token = mediaToken(item);
      return {
        type: item.type, width: item.width, height: item.height,
        preview: `/api/preview/${token}`, download: `/api/download/${token}`
      };
    }) });
  } catch {
    json(res, 502, { error: 'Không đọc được nội dung từ Instagram lúc này. Hãy thử lại sau.' });
  }
}

function limitDownload() {
  let bytes = 0;
  return new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > maxDownload) {
        done(new Error('Download exceeds size limit'));
        return;
      }
      done(null, chunk);
    }
  });
}

async function serveMedia(req, res, key, preview, signal) {
  const item = verifyMediaToken(key);
  if (!item) {
    json(res, 404, { error: 'Liên kết tệp đã hết hạn hoặc không hợp lệ. Hãy tìm lại nội dung.' });
    return;
  }

  const range = preview && item.type === 'video' ? req.headers.range : undefined;
  if (range && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(range)) {
    json(res, 416, { error: 'Phạm vi video không hợp lệ.' });
    return;
  }
  const response = await fetch(item.url, {
    redirect: 'error',
    headers: range ? { Range: range, 'Accept-Encoding': 'identity' } : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)])
  });
  const contentRange = response.headers.get('content-range');
  if (range && response.status === 416) {
    await response.body?.cancel();
    if (/^bytes \*\/\d+$/.test(contentRange)) res.setHeader('Content-Range', contentRange);
    json(res, 416, { error: 'Phạm vi video không khả dụng.' });
    return;
  }

  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const extension = extensions.get(type);
  const expectedType = item.type === 'video' ? 'video/' : 'image/';
  const length = response.headers.get('content-length');
  const partial = response.status === 206;
  const bounds = partial && contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const encoding = response.headers.get('content-encoding');
  const identity = !encoding || encoding === 'identity';
  const validPartial = range && bounds && identity && Number(bounds[1]) <= Number(bounds[2])
    && Number(bounds[2]) < Number(bounds[3]) && Number(bounds[3]) <= maxDownload
    && (length === null || Number(length) === Number(bounds[2]) - Number(bounds[1]) + 1);

  if (!response.ok || !response.body || !extension || !type.startsWith(expectedType)
      || Number(length) > maxDownload || (partial && !validPartial)) {
    await response.body?.cancel();
    json(res, 502, { error: 'Instagram không còn cung cấp tệp này hoặc tệp vượt quá dung lượng cho phép.' });
    return;
  }
  const headers = {
    'Content-Type': type,
    'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="content-ai-studio.${extension}"`,
    'Cache-Control': 'private, no-store'
  };
  if (partial) headers['Content-Range'] = contentRange;
  if (preview && item.type === 'video' && (partial || response.headers.get('accept-ranges') === 'bytes')) {
    headers['Accept-Ranges'] = 'bytes';
  }
  if (preview && length && identity) headers['Content-Length'] = length;
  res.writeHead(partial ? 206 : 200, headers);
  await pipeline(Readable.fromWeb(response.body), limitDownload(), res);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");

  const controller = new AbortController();
  res.on('close', () => controller.abort());

  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = req.method === 'GET' ? assetPath(path) : null;
    if (file) {
      const body = await readFile(new URL(file, import.meta.url));
      res.writeHead(200, { 'Content-Type': contentTypes[file.split('.').pop()] });
      res.end(body);
      return;
    }

    const mediaRequest = req.method === 'POST' && path === '/api/media';
    const fileRequest = req.method === 'GET' && path.match(/^\/api\/(download|preview)\/([^/]+)$/);
    if (!mediaRequest && !fileRequest) {
      json(res, 404, { error: 'Không tìm thấy trang.' });
      return;
    }
    if (activeRequests >= maxActiveRequests) {
      res.setHeader('Retry-After', '5');
      json(res, 503, { error: 'Trang đang bận. Hãy thử lại sau vài giây.' });
      return;
    }

    activeRequests++;
    try {
      if (mediaRequest) await lookup(req, res, controller.signal);
      else await serveMedia(req, res, fileRequest[2], fileRequest[1] === 'preview', controller.signal);
    } finally {
      activeRequests--;
    }
  } catch {
    if (!res.headersSent && !res.destroyed) {
      json(res, 502, { error: 'Không xử lý được yêu cầu lúc này.' });
    } else if (!res.destroyed) {
      res.destroy();
    }
  }
});

server.requestTimeout = 15_000;
server.listen(port, host, () => {
  console.log(`Content AI Studio đang chạy tại http://localhost:${server.address().port}`);
});
