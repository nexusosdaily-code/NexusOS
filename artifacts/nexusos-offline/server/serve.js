/**
 * Standalone production server for Expo static builds.
 *
 * Serves the output of build.js (static-build/) with two special routes:
 * - GET / or /manifest with expo-platform header → platform manifest JSON
 * - GET / without expo-platform → landing page HTML
 * Everything else falls through to static file serving from ./static-build/.
 *
 * Zero external dependencies — uses only Node.js built-ins (http, fs, path).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const STATIC_ROOT = path.resolve(__dirname, '..', 'static-build');
const TEMPLATE_PATH = path.resolve(__dirname, 'templates', 'landing-page.html');
const basePath = (process.env.BASE_PATH || '/').replace(/\/+$/, '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json',
};

function getAppName() {
  try {
    const appJsonPath = path.resolve(__dirname, '..', 'app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf-8'));
    return typeof appJson.expo?.name === 'string'
      ? appJson.expo.name
      : 'App Landing Page';
  } catch {
    return 'App Landing Page';
  }
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function toScriptString(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

function serveManifest(platform, res, method) {
  // Keep this whitelist at the file boundary as well as in the router.
  if (platform !== 'ios' && platform !== 'android') {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  serveStaticFile(`/${platform}/manifest.json`, res, method, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
  });
}

function serveLandingPage(req, res, landingPageTemplate, appName) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protocol = forwardedProto === 'http' ? 'http' : 'https';
  const rawHost = req.headers['x-forwarded-host'] || req.headers['host'];
  let host;
  // Forwarded headers are input, not HTML or URL authority. In particular,
  // do not permit credentials, path/query suffixes or markup in a hostname.
  try {
    if (typeof rawHost !== 'string' || /[\\/?#@\s<>"']/.test(rawHost)) throw new Error('Invalid host');
    const origin = new URL(`${protocol}://${rawHost}`);
    if (!origin.hostname || origin.username ||
        origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
      throw new Error('Invalid host');
    }
    host = origin.host;
  } catch {
    res.writeHead(400);
    res.end('Invalid host');
    return;
  }
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `exps://${host}${basePath}`;

  const html = landingPageTemplate
    .replace(/BASE_URL_PLACEHOLDER/g, escapeHtml(baseUrl))
    .replace(/EXPS_URL_ATTRIBUTE_PLACEHOLDER/g, escapeHtml(expsUrl))
    .replace(/EXPS_URL_JSON_PLACEHOLDER/g, toScriptString(expsUrl))
    .replace(/APP_NAME_PLACEHOLDER/g, escapeHtml(appName));

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : html);
}

// Every servable file is listed once at startup. A request only selects an
// entry from this list, so request text never becomes part of a filesystem
// path. Symbolic links are never listed.
function listExportedFiles(directory, prefix = '', files = new Map()) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return files;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    const urlPath = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) listExportedFiles(full, urlPath, files);
    else if (entry.isFile()) {
      files.set(urlPath, {
        extension: path.extname(entry.name).toLowerCase(),
        // Do not follow a link that replaced a listed file after startup.
        open: () => fs.promises.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW),
      });
    }
  }
  return files;
}

const exportedFiles = listExportedFiles(STATIC_ROOT);

async function serveStaticFile(urlPath, res, method, extraHeaders = {}) {
  const file = exportedFiles.get(urlPath);
  if (file === undefined) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  let handle;
  try {
    handle = await file.open();
    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      handle = undefined;
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME_TYPES[file.extension] || 'application/octet-stream',
      'content-length': stat.size,
      ...extraHeaders,
    });
    if (method === 'HEAD') {
      await handle.close();
      handle = undefined;
      res.end();
      return;
    }
    // Stream bundles rather than synchronously allocating a whole bundle
    // per request. Closing/aborting the response also releases its file.
    const stream = handle.createReadStream();
    handle = undefined; // The stream now owns the descriptor.
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(error.code === 'EACCES' || error.code === 'ELOOP' ? 403 : 404);
    res.end('Not Found');
  }
}

const landingPageTemplate = fs.readFileSync(TEMPLATE_PATH, 'utf-8');
const appName = getAppName();

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let pathname;
  try {
    // The request Host must never participate in parsing an asset path.
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    if (pathname.includes('\0') || pathname.includes('\\')) throw new Error('Invalid path');
  } catch {
    res.writeHead(400);
    res.end('Invalid path');
    return;
  }

  if (basePath && pathname.startsWith(basePath)) {
    if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    pathname = pathname.slice(basePath.length) || '/';
  }

  if (pathname === '/' || pathname === '/manifest') {
    const platform = req.headers['expo-platform'];
    if (platform === 'ios' || platform === 'android') {
      return serveManifest(platform, res, req.method);
    }

    if (pathname === '/') {
      return serveLandingPage(req, res, landingPageTemplate, appName);
    }
  }

  serveStaticFile(pathname, res, req.method);
});

const port = parseInt(process.env.PORT || '3000', 10);
server.listen(port, '0.0.0.0', () => {
  console.log(`Serving static Expo build on port ${port}`);
});
