import { get, del } from '@vercel/blob';
import { validateLfsMetadata, verifyGitHubPushAccess } from '../lib/github-auth.js';

export const config = { api: { bodyParser: { sizeLimit: '1mb' }, responseLimit: false }, maxDuration: 300 };
const LFS_BATCH_ACCEPT = 'application/vnd.git-lfs+json';

function validateSignedUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('GitHub returned an invalid LFS storage URL.'); }
  const host = url.hostname.toLowerCase();
  const githubHost = host === 'github.com' || host.endsWith('.github.com') ||
    host === 'githubusercontent.com' || host.endsWith('.githubusercontent.com') ||
    host === 'githubassets.com' || host.endsWith('.githubassets.com');
  const awsHost = host.endsWith('.amazonaws.com') || host.endsWith('.amazonaws.com.cn');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !(githubHost || awsHost)) {
    throw new Error('GitHub returned an unsupported or unsafe LFS storage URL.');
  }
  return url.toString();
}

async function readError(response) {
  return (await response.text().catch(() => '')).slice(0, 600) || response.statusText;
}

async function uploadToSignedStorage(action, stream, size) {
  const href = validateSignedUrl(action?.href);
  const headers = new Headers(action?.header || {});
  if (!headers.has('content-length')) headers.set('content-length', String(size));
  const response = await fetch(href, {
    method: 'PUT', headers, body: stream, duplex: 'half', redirect: 'error', signal: AbortSignal.timeout(240_000),
  });
  if (!response.ok) throw new Error(`GitHub LFS storage rejected the upload (${response.status}): ${await readError(response)}`);
}

async function verifyLfsObject(action, oid, size) {
  if (!action?.href) return;
  const href = validateSignedUrl(action.href);
  const headers = new Headers(action.header || {});
  headers.set('Accept', LFS_BATCH_ACCEPT);
  headers.set('Content-Type', LFS_BATCH_ACCEPT);
  const response = await fetch(href, {
    method: 'POST', headers, body: JSON.stringify({ oid, size }), redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub LFS verification failed (${response.status}): ${await readError(response)}`);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  let pathname;
  try {
    const body = req.body || {};
    const { githubToken, repoFullName, branch, oid, size } = body;
    const repo = validateLfsMetadata(body);
    if (typeof branch !== 'string' || !branch || branch.length > 255 || /[\u0000-\u001f\u007f]/.test(branch)) throw new Error('Invalid Git branch.');
    pathname = body.pathname;
    const expectedPrefix = `kiln-lfs/${repo.owner}/${repo.repo}/${oid}`;
    if (typeof pathname !== 'string' || !pathname.startsWith(expectedPrefix) || pathname.length > 1024) throw new Error('The temporary LFS object path is invalid.');

    const account = await verifyGitHubPushAccess(githubToken, repoFullName);
    const blob = await get(pathname, { access: 'private' });
    if (!blob || blob.statusCode !== 200 || !blob.stream) throw new Error('The temporary LFS object could not be read from private Vercel Blob.');
    if (blob.blob.size !== size) throw new Error('The staged LFS object size does not match the original file.');

    const batchUrl = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}.git/info/lfs/objects/batch`;
    const basic = Buffer.from(`${account.login}:${githubToken}`, 'utf8').toString('base64');
    const batch = await fetch(batchUrl, {
      method: 'POST',
      headers: { Accept: LFS_BATCH_ACCEPT, 'Content-Type': LFS_BATCH_ACCEPT, Authorization: `Basic ${basic}` },
      body: JSON.stringify({ operation: 'upload', transfers: ['basic'], hash_algo: 'sha256', ref: { name: `refs/heads/${branch}` }, objects: [{ oid, size }] }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!batch.ok) throw new Error(`GitHub LFS negotiation failed (${batch.status}): ${await readError(batch)}`);
    const payload = await batch.json();
    const object = payload.objects?.[0];
    if (!object) throw new Error('GitHub LFS returned no upload result.');
    if (object.error) throw new Error(`GitHub LFS rejected the object (${object.error.code || 'error'}): ${object.error.message || 'unknown error'}`);
    if (object.actions?.upload) {
      await uploadToSignedStorage(object.actions.upload, blob.stream, size);
      await verifyLfsObject(object.actions.verify, oid, size);
    }
    return res.status(200).json({ ok: true, oid, size, alreadyPresent: !object.actions?.upload });
  } catch (error) {
    return res.status(502).json({ error: error?.message || 'Git LFS transfer failed.' });
  } finally {
    if (pathname) {
      try { await del(pathname, { access: 'private' }); } catch { /* best-effort cleanup */ }
    }
  }
}
