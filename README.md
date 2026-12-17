# Policy Intelligence Platform

**Live demo:** [policy-intelligence-platform.vercel.app](https://policy-intelligence-platform.vercel.app/)

A shared workspace for searching workplace policies, uploading source documents, and reviewing the text behind each answer.

## Features

- Email sign-in with owner and collaborator access
- Private PDF, TXT, and Markdown uploads
- Full-text policy search with numbered rule references and source documents
- Optional OpenAI answer generation; source retrieval works without an API key
- Per-member chat history and live document updates

**Stack:** Next.js, TypeScript, Supabase Auth, PostgreSQL, Storage, Realtime, and Vercel.

## Local setup

Requirements: Node.js 22 (or 20.9+), npm, and a Supabase project.

1. In the Supabase SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql).
2. Set the Supabase Site URL to `http://localhost:3000` and allow `http://localhost:3000/**` in Authentication URL Configuration.
3. Clone this repository and enter its folder:

   ```bash
   git clone https://github.com/Prabhaskodela/policy-intelligence-platform.git
   cd policy-intelligence-platform
   ```

4. Copy `.env.example` to `.env.local`. Add the project URL and public anon or publishable key from the same Supabase project. Use the base URL, such as `https://your-project-ref.supabase.co`; do not append `/rest/v1`.
5. Install and start:

   ```bash
   npm ci
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000). The first account becomes the workspace owner. Create Deva's account first; later accounts, including Jai, are collaborators. Confirm each email if Supabase email confirmation is enabled.

`OPENAI_API_KEY` is optional. Without a working key, the assistant returns relevant policy text from the shared library. Never put a Supabase service-role or secret key in a `NEXT_PUBLIC_` variable. `.env.local` is ignored by Git.

## Deploy

Import the repository into Vercel with the project root set to `.`. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel's Environment Variables. Add `OPENAI_API_KEY` only if generated responses are required. Set the Supabase Site URL and redirect allow list to include the deployed Vercel domain, then deploy.

Uploaded files and workspace data are stored in Supabase. Vercel's local filesystem is not used for persistence.

## Verify

```bash
npm run typecheck
npm run build
```

The SQL setup and `demo-policies/` include ten fictional, structured policy examples. Answers show the matching rule identifiers and source documents; when no matching rule is found, the assistant says so instead of inventing a policy. Uploads support text-based PDF, TXT, and Markdown files up to 4 MB. Scanned PDFs and OCR are not supported. Sample policies are for demonstration only and do not describe a real employer's policies.

