// Both HTTP and the browser socket must address this exact loopback origin.
export function isTrustedRequest(req, port, socket = false) {
  const host = '127.0.0.1:' + port;
  const h = req.headers;
  if (h.host !== host || !req.url?.startsWith('/') || req.url.startsWith('//') ||
      req.url.includes('\\')) return false;
  if (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site'])) return false;
  if (h.origin !== undefined) return h.origin === 'http://' + host;
  return !socket && ['GET', 'HEAD'].includes(req.method);
}
