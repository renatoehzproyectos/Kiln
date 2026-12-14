# Kiln

Fire a zip into a GitHub repo. Pick a zip, pick a repo, push.

Open **Settings** to add, change or remove your GitHub token (saved in localStorage).

Deploys use the Vercel API through the small `api/vercel.js` function (the Vercel API blocks browser calls); your Vercel token is forwarded per request and never stored server-side.

Pushing unpacks the zip locally and commits through GitHub's Git Data API. Regular files stay in the browser. Files larger than 100 MB are staged temporarily in a **private Vercel Blob store**; a Vercel Function streams each object to GitHub LFS so the browser never contacts GitHub's signed LFS storage host. For this LFS flow, your GitHub token is sent over HTTPS to your own Kiln Vercel functions for authorization and transfer, and is never logged or stored.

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
Import the repo on Vercel. Vite is auto-detected. To enable large-file Git LFS uploads, open **Storage → Create Database → Blob**, create a **Private** Blob store, and connect it to this Vercel project for Production and Preview. Deploy again so the `BLOB_READ_WRITE_TOKEN` is available to Functions. Ordinary (non-LFS) pushes do not require Blob.

## Token
Create a fine-grained token at github.com/settings/personal-access-tokens/new
with **Contents: read and write** on the repos you want (or a classic token with `repo`).

## Layout
```
index.html          markup
src/main.js         UI wiring
src/lib/github.js   API client + repo list
src/lib/zip.js      unzip, root detection
src/lib/push.js     plan (diff) and execute (blobs, tree, commit, ref)
api/lfs-blob.js     authorizes private multipart Blob staging uploads
api/lfs-transfer.js streams staged objects from private Blob to GitHub LFS
lib/github-auth.js validates GitHub token and repository push access
src/styles/         theme tokens, app styles
```

Limits: empty repos (no commits) aren't supported. Files larger than 100 MB (100,000,000 bytes; decimal) are stored with Git LFS rather than as regular Git blobs. GitHub LFS per-file limits depend on plan (2 GB Free/Pro, 4 GB Team, 5 GB Enterprise Cloud), and LFS storage/bandwidth quotas or billing may apply. Files over the applicable plan limit are rejected by GitHub. Clones/downloads need Git LFS support to retrieve the original large-file contents; the repository itself contains small pointer files.

## Deploy to Vercel
Add a Vercel token in Settings, pick a repo, press **Deploy to Vercel**, review the settings, deploy. The Vercel GitHub app must be installed for the repo's owner. `api/vercel.js` only runs on Vercel (or `vercel dev`).

## Supabase login
Add a Supabase access token in Settings, then **Set up login with Supabase**: create (or pick) a project, wait for it to be healthy, create a `profiles` table with row-level security and a signup trigger, set site URL / redirects / email confirmation, fetch the public anon key, and optionally write `*_SUPABASE_URL` and `*_SUPABASE_ANON_KEY` to a Vercel project. The service_role key is never read. Uses `api/supabase.js`, a proxy like the Vercel one.

## Finish setup
**Finish setup** deploys the zip's `supabase/functions/*` (via `api/supabase-deploy.js`), sets the secrets `RESEND_API_KEY`, `FROM_EMAIL`, `APP_URL`, switches Supabase's email to Resend SMTP, and sets Site URL / Redirect URLs. Verifying your sending domain in Resend is a DNS step Kiln cannot do.
