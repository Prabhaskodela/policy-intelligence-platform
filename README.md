# Policy Intelligence Platform

A private workspace for finding answers in workplace policies. Team members can search a shared library, upload policy files, and see which source documents support each response.

The sample policies included in this repository are fictional. The application uses Supabase for authentication, PostgreSQL, and private file storage. OpenAI is optional; without it, the assistant returns matching policy text directly.

## Features

- Email and password sign-in with owner and collaborator roles.
- Shared policy library with private PDF, TXT, and Markdown uploads.
- PDF text extraction and searchable document content.
- Full-text search with a document-ranking fallback for natural-language questions.
- Optional OpenAI responses grounded in retrieved policy text.
- Source references, per-user chat history, and live library updates.
- Responsive dark interface with loading, empty, and error states.

## Requirements

- Node.js 22 (or Node.js 20.9 or newer)
- npm
- A Supabase project

The `.nvmrc` file selects Node.js 22 for nvm users. Dependency versions are locked in `package-lock.json`.

## Run locally

### 1. Get the project

```bash
git clone https://github.com/Prabhaskodela/policy-intelligence-platform.git
cd policy-intelligence-platform
```

### 2. Set up Supabase

Create a Supabase project. In its SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql). The script creates the tables, access rules, private Storage bucket, search function, and five fictional sample policies. It can also be run again to repair profiles for accounts created before the profile trigger was installed.

In Supabase **Authentication → URL Configuration**, set the Site URL to `http://localhost:3000` and add `http://localhost:3000/**` to the redirect URLs.

### 3. Configure environment variables

Copy the example file:

```bash
cp .env.example .env.local
```

On Windows PowerShell, use `Copy-Item .env.example .env.local`.

Edit `.env.local` and set the project URL and public anon or publishable key from the same Supabase project where you ran the SQL. The URL should look like `https://your-project-ref.supabase.co`; do not add `/rest/v1` or another path.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-public-anon-or-publishable-key
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
```

The OpenAI key is optional. Never use a Supabase service-role or secret key in either `NEXT_PUBLIC_` variable. `.env.local` is excluded from Git.

### 4. Install and start

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). If you change `.env.local` while the server is running, stop it and start it again so the new settings load.

Create the Deva account first. If email confirmation is enabled, confirm the email before signing in. The first account becomes the workspace owner; later accounts, including Jai, are collaborators.

## Verify a change

```bash
npm run typecheck
npm run build
```

The build uses Next.js with Webpack. The project has no separate Tailwind setup or generated CSS configuration.

## Use the sample workspace

After running the SQL, the Policy Knowledge Base should contain five fictional examples. Try asking:

- How much annual leave can I carry over?
- What are our core collaboration hours?
- How should I report a workplace concern?

To test file upload, use one of the Markdown files in `demo-policies/`. Uploads accept text-based PDF, TXT, and Markdown files up to 4 MB. Scanned PDFs need OCR before upload. The original file is stored in the private `policy-documents` bucket; its searchable text and metadata are stored in `public.documents`.

## Deploy to Vercel

1. Import this GitHub repository into Vercel. Keep the project root set to `.` and use the detected Next.js settings.
2. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel's Environment Variables. Add `OPENAI_API_KEY` only if generated answers are wanted; `OPENAI_MODEL` is optional.
3. Deploy the project.
4. In Supabase **Authentication → URL Configuration**, set the Site URL to the Vercel domain and add that domain to the redirect URLs. Keep `http://localhost:3000/**` for local development.
5. Redeploy after changing Vercel environment variables.

The application stores uploaded files and workspace data in Supabase, not on Vercel's local filesystem. Later pushes to the connected GitHub branch deploy automatically.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The app shows zero policy documents | Confirm the URL and public key belong to the project where the SQL was run. Re-run the current `supabase/schema.sql`, refresh, and sign in again. |
| A question returns no matching text | Confirm the document appears in the Knowledge Base and that the signed-in account can read it. The sample policy may not define the specific rule being asked about. |
| Upload does not complete | Use PDF, TXT, or Markdown under 4 MB. Confirm the latest schema created the `policy-documents` bucket and its upload policy. Read the error shown by the app. |
| Sign-in says email is not confirmed | Confirm the Supabase Auth email first, then return to the app and sign in. |
| Supabase URL or request path is invalid | Use the project URL only, such as `https://your-project-ref.supabase.co`; do not append `/rest/v1`. |
| Generated answer service is unavailable | Check the server-side OpenAI key and model. Policy text retrieval remains available without a valid OpenAI key. |

## Access and data boundaries

Each Supabase project is one shared workspace. Authenticated members can read the shared policy library and upload files under their own Storage folder. The workspace owner can remove library entries. Chat history is private to each account. Email invitations, OCR, audit logging, and multi-organization administration are not included.

All policies in `supabase/schema.sql` and `demo-policies/` are fictional portfolio examples, not employment, legal, or benefits guidance.

