// Shared GitHub authorization checks for the temporary LFS staging endpoints.
// Never log or return the supplied GitHub token.
export function parseRepoFullName(value) {
  if (typeof value !== 'string') return null;
  const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?)\/([A-Za-z0-9_.-]{1,100})$/.exec(value);
  return match ? { owner: match[1], repo: match[2] } : null;
}

export function validateLfsMetadata({ githubToken, repoFullName, oid, size }) {
  const repo = parseRepoFullName(repoFullName);
  if (typeof githubToken !== 'string' || githubToken.length < 20 || githubToken.length > 512) {
    throw new Error('A valid GitHub token is required for Git LFS.');
  }
  if (!repo) throw new Error('Invalid GitHub repository name.');
  if (typeof oid !== 'string' || !/^[a-f0-9]{64}$/.test(oid)) throw new Error('Invalid LFS SHA-256 object ID.');
  if (!Number.isSafeInteger(size) || size <= 100_000_000 || size > 5 * 1024 ** 3) {
    throw new Error('Invalid Git LFS object size.');
  }
  return repo;
}

export async function verifyGitHubPushAccess(token, repoFullName) {
  const repo = parseRepoFullName(repoFullName);
  if (!repo) throw new Error('Invalid GitHub repository name.');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const userResponse = await fetch('https://api.github.com/user', { headers, signal: AbortSignal.timeout(15000) });
  if (!userResponse.ok) throw new Error('GitHub rejected the supplied token. Check that it is still valid.');
  const user = await userResponse.json();
  if (!user?.login) throw new Error('GitHub did not identify the authenticated account.');

  const repoResponse = await fetch(`https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`, {
    headers, signal: AbortSignal.timeout(15000),
  });
  if (!repoResponse.ok) throw new Error('The GitHub token cannot access the selected repository.');
  const repository = await repoResponse.json();
  if (repository.permissions?.push !== true) throw new Error('The GitHub token does not have push permission for this repository.');
  return { login: user.login, ...repo };
}
