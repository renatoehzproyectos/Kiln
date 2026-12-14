// GitHub LFS control-plane proxy.
// The browser cannot reliably call github.com's LFS Batch endpoint because of CORS.
// Large object bytes are still uploaded directly to GitHub's signed storage URL so
// they do not pass through Vercel's function request-body limit.
const JSON_TYPE = 'application/vnd.git-lfs+json';
const MAX_BODY = 64 * 1024;

function json(res, status, data) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.send(JSON.stringify(data));
}

function validRepoPart(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(value) && value !== '.' && value !== '..';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed.' });
  }

  const token = req.headers['x-github-token'];
  if (typeof token !== 'string' || !token.trim() || token.length > 500) {
    return json(res, 401, { error: 'Missing or invalid GitHub token.' });
  }

  const rawLength = Number(req.headers['content-length'] || 0);
  if (rawLength > MAX_BODY) return json(res, 413, { error: 'LFS control request is too large.' });

  const body = req.body || {};
  try {
    if (body.operation === 'batch') {
      const { owner, repo, branch, username, oid, size } = body;
      if (![owner, repo].every(validRepoPart) || typeof branch !== 'string' || !branch || branch.length > 250 ||
          typeof username !== 'string' || !username || username.length > 100 ||
          !/^[a-f0-9]{64}$/i.test(oid || '') || !Number.isSafeInteger(size) || size <= 0) {
        return json(res, 400, { error: 'Invalid Git LFS batch parameters.' });
      }

      const endpoint = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git/info/lfs/objects/batch`;
      const credentials = Buffer.from(`${username}:${token}`).toString('base64');
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: JSON_TYPE,
          'Content-Type': JSON_TYPE,
          Authorization: `Basic ${credentials}`,
        },
        body: JSON.stringify({
          operation: 'upload', transfers: ['basic'], hash_algo: 'sha256',
          ref: { name: `refs/heads/${branch}` }, objects: [{ oid, size }],
        }),
      });
      const text = await upstream.text();
      if (!upstream.ok) return json(res, upstream.status, { error: text.slice(0, 2000) || upstream.statusText });
      let result;
      try { result = JSON.parse(text); } catch { return json(res, 502, { error: 'GitHub returned invalid LFS batch JSON.' }); }
      const object = result.objects?.[0];
      if (!object || object.error) return json(res, 422, { error: object?.error?.message || 'GitHub returned no LFS upload object.' });
      const upload = object.actions?.upload;
      const verify = object.actions?.verify;
      if (upload && (!upload.href || !/^https:\/\//i.test(upload.href) || (upload.header != null && (typeof upload.header !== 'object' || Array.isArray(upload.header))))) {
        return json(res, 502, { error: 'GitHub returned an invalid LFS upload action.' });
      }
      if (verify) {
        // Parse rather than regex-match: valid HTTPS URLs may explicitly include :443.
        // Keep verification pinned to GitHub's own LFS API to prevent SSRF.
        let verifyUrl;
        try { verifyUrl = new URL(verify.href); } catch {
          return json(res, 502, { error: 'GitHub returned an invalid LFS verification URL.' });
        }
        if (verifyUrl.protocol !== 'https:' || !['github.com', 'lfs.github.com'].includes(verifyUrl.hostname.toLowerCase()) ||
            (verifyUrl.port && verifyUrl.port !== '443') || verifyUrl.username || verifyUrl.password ||
            !verifyUrl.pathname.includes('/info/lfs/')) {
          return json(res, 502, { error: `GitHub returned an unsupported LFS verification endpoint (host: ${verifyUrl.hostname || 'unknown'}).` });
        }
      }
      return json(res, 200, { object: { oid: object.oid, size: object.size, upload: upload || null, verify: verify || null } });
    }

    if (body.operation === 'verify') {
      const { href, oid, size, headers = {} } = body;
      let target;
      try { target = new URL(href); } catch { return json(res, 400, { error: 'Invalid LFS verification URL.' }); }
      if (target.protocol !== 'https:' || !['github.com', 'lfs.github.com'].includes(target.hostname.toLowerCase()) || !target.pathname.includes('/info/lfs/')) {
        return json(res, 400, { error: 'Unsupported LFS verification URL.' });
      }
      if (!/^[a-f0-9]{64}$/i.test(oid || '') || !Number.isSafeInteger(size) || size <= 0 ||
          !headers || typeof headers !== 'object' || Array.isArray(headers)) {
        return json(res, 400, { error: 'Invalid LFS verification parameters.' });
      }
      const safeHeaders = {};
      for (const [key, value] of Object.entries(headers)) {
        if (!/^[A-Za-z0-9-]{1,80}$/.test(key) || typeof value !== 'string' || value.length > 2000) {
          return json(res, 400, { error: 'Invalid LFS verification headers.' });
        }
        safeHeaders[key] = value;
      }
      const upstream = await fetch(target, {
        method: 'POST',
        headers: { Accept: JSON_TYPE, 'Content-Type': JSON_TYPE, ...safeHeaders },
        body: JSON.stringify({ oid, size }),
      });
      if (!upstream.ok) return json(res, upstream.status, { error: (await upstream.text()).slice(0, 1000) || upstream.statusText });
      return json(res, 200, { verified: true });
    }

    return json(res, 400, { error: 'Unknown GitHub LFS operation.' });
  } catch (error) {
    return json(res, 502, { error: `GitHub LFS proxy failed: ${error?.message || 'unknown error'}` });
  }
}
