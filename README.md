# Policy Intelligence Platform

A secure, searchable workspace for workplace policies. Team members can upload policy documents, ask questions in plain language, and review the source material behind each answer.

The application uses Next.js, Supabase, and optional OpenAI. It supports PDF, TXT, and Markdown files, private document storage, authenticated roles, persistent chat history, and live updates to the shared library.

**Workspace owner:** Deva  ·  **Collaborator:** Jai  ·  **Assistant:** Policy Intelligence Assistant

## Capabilities

- Email and password authentication with persistent sessions.
- Shared document library backed by PostgreSQL and private Supabase Storage.
- PDF text extraction and TXT/Markdown ingestion, with a 4 MB per file limit.
- PostgreSQL full-text search to retrieve relevant policies for a question.
- Source text responses by default; optional OpenAI answers grounded in retrieved documents.
- Per-user conversation history and real-time library updates.
- Database-enforced owner and collaborator permissions. Owners can remove documents; collaborators can read policies and ask questions.
- Responsive dark interface with loading, empty, error, and upload states.

## How a question is answered

1. The server verifies the signed-in user.
2. PostgreSQL full-text search retrieves up to eight matching policy documents under that user's database permissions.
3. Without an OpenAI key, the application returns matching policy passages directly. With a key, the retrieved passages are sent to the configured model with instructions to answer only from those sources.
4. The conversation and source references are saved to the member's account.

## Technology

| Area | Implementation |
| --- | --- |
| Application | Next.js App Router, React, TypeScript |
| Authentication | Supabase Auth |
| Database and retrieval | Supabase PostgreSQL, full-text search, Row Level Security |
| File storage | Private Supabase Storage bucket |
| Live updates | Supabase Realtime |
| Answer generation | OpenAI API (optional) |
| Hosting | Vercel |

## Run locally

Requirements: Node.js 20.9 or later and npm.

1. Create a Supabase project.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor. This creates the schema, access policies, private storage bucket, search function, and synthetic sample policies.
3. Create a local environment file and install dependencies:

```bash
cp .env.example .env.local
npm install
```

4. Add the Supabase URL and public anon/publishable key to `.env.local`. Add an OpenAI key only if generated answers are wanted.
5. Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). To check types and create a production build, run `npm run typecheck` and `npm run build`.

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase public anon or publishable key. Access is restricted by Row Level Security. Never put a service-role key in a `NEXT_PUBLIC_` variable. |
| `OPENAI_API_KEY` | No | Enables generated answers. Used only by the server route. |
| `OPENAI_MODEL` | No | Model name; defaults to `gpt-4o-mini`. |

## Deploy to Vercel

1. Create a GitHub repository named `policy-intelligence-platform` and push the contents of this directory to its root.
2. Import the repository from the Vercel dashboard. Keep the root directory set to `.`.
3. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the Vercel project environment variables. Add `OPENAI_API_KEY` and `OPENAI_MODEL` if generated answers are required.
4. Deploy the project.
5. In Supabase **Authentication → URL Configuration**, set the Site URL to the deployed Vercel URL and add that URL to the redirect allow list. Add `http://localhost:3000/**` for local development.
6. Create Deva's account first. The database assigns owner access to the first registered account. Jai can then sign up and receives collaborator access. If email confirmation is enabled, confirm each account before signing in.

The schema also backfills profiles for accounts created before the trigger was installed. If an existing signed-in user has no workspace profile, run the current `supabase/schema.sql` again, then refresh the app. The script uses idempotent table, policy, bucket, and seed operations.

### Upload troubleshooting

- Uploads accept text-based PDF, TXT, and Markdown files up to 4 MB. Scanned PDFs need OCR before upload.
- The app stores the original file in the private `policy-documents` bucket and its extracted text in `public.documents`. It reports success only after both writes finish.
- If an upload fails, the message identifies whether Storage rejected the file or the database rejected its searchable record. Check that the latest schema has been run against the same Supabase project configured in `.env.local`.

Vercel deploys subsequent pushes to the connected GitHub repository automatically. See the [Vercel Git deployment guide](https://vercel.com/docs/git).

## Access model

This starter configures a single shared workspace per Supabase project. The first account receives the owner role; later accounts are collaborators. Role assignment happens in a database trigger, and row level security controls document and conversation access. Jai joins by creating an account from the deployed app; email invitations are not included.

The five policies in `supabase/schema.sql` and the Markdown files in `demo-policies/` are fictional examples. They are included to demonstrate upload, search, retrieval, and citations. Replace them with approved content before using the app for an organization.

## Project structure

```text
app/
  api/chat/route.ts       Authenticated search and answer endpoint
  api/extract/route.ts    Authenticated PDF text extraction
  globals.css             Responsive dark interface
  layout.tsx              Metadata and global styles
  page.tsx                Workspace, library, access, and chat views
lib/supabase.ts           Supabase client and request authentication
supabase/schema.sql       Tables, search function, access policies, sample data
demo-policies/            Fictional Markdown policy examples
```

## Scope

Scanned PDFs and OCR are not supported. Workspace membership is shared within one Supabase project; organization creation, email invitations, audit logging, and multi-tenant administration are outside this version. OpenAI processing is optional; when enabled, retrieved policy excerpts are sent to the configured OpenAI account.

