import { NextResponse } from 'next/server';
import pdf from 'pdf-parse';
import { authenticatedClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const maxDuration = 15;

export async function POST(request: Request) {
  try {
    const auth = await authenticatedClient(request);
    if (!auth) return NextResponse.json({ error: 'Sign in before uploading policy documents.' }, { status: 401 });
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a PDF file to upload.' }, { status: 400 });
    if (file.size > 4 * 1024 * 1024) return NextResponse.json({ error: 'PDF files must be under 4 MB.' }, { status: 413 });
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return NextResponse.json({ error: 'This endpoint accepts PDF files only.' }, { status: 415 });
    const parsed = await pdf(Buffer.from(await file.arrayBuffer()));
    const text = parsed.text.trim();
    if (!text) return NextResponse.json({ error: 'No readable text found. Scanned PDFs need OCR before upload.' }, { status: 422 });
    return NextResponse.json({ text: text.slice(0, 40000) });
  } catch (error) {
    console.error('PDF extraction failed:', error);
    return NextResponse.json({ error: 'Could not read this PDF. Try a text based PDF or a TXT/Markdown file.' }, { status: 422 });
  }
}
