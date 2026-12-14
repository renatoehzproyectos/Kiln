import { handleUpload } from '@vercel/blob/client';
import { validateLfsMetadata, verifyGitHubPushAccess } from '../lib/github-auth.js';

export const config = { api: { bodyParser: { sizeLimit: '1mb' } } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Invalid Blob upload request.' });
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        let metadata;
        try { metadata = JSON.parse(clientPayload || '{}'); }
        catch { throw new Error('Invalid LFS upload metadata.'); }
        const repo = validateLfsMetadata(metadata);
        const expectedPrefix = `kiln-lfs/${repo.owner}/${repo.repo}/${metadata.oid}`;
        if (typeof pathname !== 'string' || !pathname.startsWith(expectedPrefix)) {
          throw new Error('The requested temporary Blob path is not authorized.');
        }
        await verifyGitHubPushAccess(metadata.githubToken, metadata.repoFullName);
        return {
          allowedContentTypes: ['application/octet-stream'],
          maximumSizeInBytes: metadata.size,
          addRandomSuffix: true,
          tokenPayload: JSON.stringify({ repoFullName: metadata.repoFullName, oid: metadata.oid, size: metadata.size }),
        };
      },
      onUploadCompleted: async () => {
        // The browser calls /api/lfs-transfer after the multipart upload finishes.
      },
    });
    return res.status(200).json(result);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Could not authorize the temporary LFS upload.' });
  }
}
