# Kiln

Fire a zip into a GitHub repo. Pick a zip, pick a repo, push.

Open **Settings** to add, change or remove your GitHub token (saved in localStorage).

Deploys use the Vercel API through the small `api/vercel.js` function (the Vercel API blocks browser calls); your Vercel token is forwarded per request and never stored server-side. Git LFS negotiation and verification use `api/github-lfs.js` to avoid browser CORS restrictions on GitHub's LFS control endpoint.

The zip is unpacked locally in the browser and committed through GitHub's Git Data API. For Git LFS only, Kiln sends the GitHub token to its same-origin Vercel function to negotiate the small LFS batch/verification requests; the function does not store or log the token. Large file bytes are uploaded directly from the browser to the signed storage URL returned by GitHub, avoiding Vercel's function body-size limit.

## Flow
1. Drop a `.zip` (the root folder is auto-detected; change it if needed).
2. Pick a repo (sorted by latest push; type to filter, Enter picks the first).
3. Choose **Update** (add/overwrite) or **Replace** (mirror the zip, with a delete confirmation).
4. Push.

Unchanged files are detected by git blob hash and skipped. Files larger than 100 MB (100,000,000 bytes; decimal) are uploaded automatically through Git LFS; Kiln commits the standard LFS pointer and adds exact-path `.gitattributes` rules.

## Develop
```bash
npm install
npm run dev
```

## Deploy
Import the repo on Vercel. Vite is auto-detected, no env vars needed.

## Token
Create a fine-grained token at github.com/settings/personal-access-tokens/new
with **Contents: read and write** on the repos you want (or a classic token with `repo`).

## Layout
```
index.html          markup
src/main.js         UI wiring
src/lib/github.js   API client + repo list
src/lib/zip.js      unzip, root detection
src/lib/push.js     plan (diff), Git LFS upload, and execute (blobs, tree, commit, ref)
api/github-lfs.js   same-origin proxy for Git LFS batch negotiation and verification
src/styles/         theme tokens, app styles
```

Limits: empty repos (no commits) aren't supported. Files larger than 100 MB (100,000,000 bytes; decimal) are stored with Git LFS rather than as regular Git blobs. GitHub LFS per-file limits depend on plan (2 GB Free/Pro, 4 GB Team, 5 GB Enterprise Cloud), and LFS storage/bandwidth quotas or billing may apply. Files over the applicable plan limit are rejected by GitHub. Clones/downloads need Git LFS support to retrieve the original large-file contents; the repository itself contains small pointer files.

## Deploy to Vercel
Add a Vercel token in Settings, pick a repo, press **Deploy to Vercel**, review the settings, deploy. The Vercel GitHub app must be installed for the repo's owner. `api/vercel.js` only runs on Vercel (or `vercel dev`).

## Supabase login
Add a Supabase access token in Settings, then **Set up login with Supabase**: create (or pick) a project, wait for it to be healthy, create a `profiles` table with row-level security and a signup trigger, set site URL / redirects / email confirmation, fetch the public anon key, and optionally write `*_SUPABASE_URL` and `*_SUPABASE_ANON_KEY` to a Vercel project. The service_role key is never read. Uses `api/supabase.js`, a proxy like the Vercel one.

## Finish setup
**Finish setup** deploys the zip's `supabase/functions/*` (via `api/supabase-deploy.js`), sets the secrets `RESEND_API_KEY`, `FROM_EMAIL`, `APP_URL`, switches Supabase's email to Resend SMTP, and sets Site URL / Redirect URLs. Verifying your sending domain in Resend is a DNS step Kiln cannot do.
