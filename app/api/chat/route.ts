import { NextResponse } from 'next/server';
import OpenAI from 'openai';
import { authenticatedClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const maxDuration = 30;

type Policy = { id: string; title: string; content: string; rank: number };
const stopWords = new Set(['how','what','when','where','which','who','why','many','much','can','could','would','should','will','shall','may','might','must','have','has','had','does','did','doing','are','was','were','been','being','the','and','but','for','from','with','about','into','onto','over','under','this','that','these','those','there','here','their','they','them','your','our','its','his','her','you','i','we','me','my','a','an','to','of','in','on','at','by','as','is','it','be','do','or']);
const synonyms: Record<string,string> = { leaves:'leave', days:'day', weeks:'week', months:'month', hours:'hour', policies:'policy', carry:'carryover' };
const terms = (value: string) => (value.toLowerCase().match(/[a-z0-9]+/g) || [])
  .filter(word => word.length > 2 && !stopWords.has(word))
  .map(word => synonyms[word] || word);

function buildRetrievalAnswer(docs: Policy[], question: string) {
  const words = terms(question);
  const excerpts = docs.flatMap(doc => doc.content.split(/(?<=[.!?])\s+/).map(text => ({ text: text.trim(), doc, score: words.filter(word => text.toLowerCase().includes(word)).length })))
    .filter(item => item.text.length > 0).sort((a,b)=>b.score-a.score).slice(0,3);
  const answer = excerpts.length ? `Here are the most relevant statements in your policy library:\n\n${excerpts.map(item => `• ${item.text}`).join('\n\n')}` : 'I could not find an answer in the current policy library. Contact People Operations for guidance.';
  const sources = [...new Map(excerpts.map(item => [item.doc.id, { id: item.doc.id, title: item.doc.title }])).values()];
  return { answer, sources };
}

function rankPolicies(docs: Omit<Policy, 'rank'>[], queryTerms: string[]): Policy[] {
  return docs.map(doc => {
    const searchableText = `${doc.title} ${doc.content}`.toLowerCase();
    return { ...doc, rank: queryTerms.reduce((score, term) => score + (searchableText.includes(term) ? 1 : 0), 0) };
  }).filter(doc => doc.rank > 0).sort((a,b) => b.rank - a.rank).slice(0,8);
}

export async function POST(request: Request) {
  try {
    const auth = await authenticatedClient(request);
    if (!auth) return NextResponse.json({ error: 'Sign in to ask a policy question.' }, { status: 401 });
    const body = await request.json();
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1200) : '';
    if (!question) return NextResponse.json({ error: 'Enter a question to continue.' }, { status: 400 });

    const queryTerms = terms(question);
    const searchQuery = queryTerms.length ? [...new Set(queryTerms)].join(' OR ') : question;
    const { data: policies, error: searchError } = await auth.client.rpc('search_policy_documents', { search_query: searchQuery, result_limit: 8 });
    if (searchError) console.error('Policy full-text search failed; trying workspace documents:', { code: searchError.code, message: searchError.message });
    let docs = (policies || []) as Policy[];
    if (searchError || !docs.length) {
      const { data: workspaceDocs, error: documentsError } = await auth.client.from('documents')
        .select('id,title,content').order('created_at', { ascending: false }).limit(50);
      if (documentsError) {
        console.error('Policy document read failed:', { code: documentsError.code, message: documentsError.message });
        return NextResponse.json({ error: 'Policy documents are unavailable to this account. Check the shared library access rules and try again.' }, { status: 503 });
      }
      docs = rankPolicies((workspaceDocs || []) as Omit<Policy, 'rank'>[], queryTerms);
    }
    if (!docs.length) return NextResponse.json({ mode: 'retrieval', answer: 'No matching policy text was found. Check that your account can access the shared policy library, then contact People Operations if the policy is not there.', sources: [] });

    const key = process.env.OPENAI_API_KEY;
    if (!key) {
      return NextResponse.json({ mode: 'retrieval', ...buildRetrievalAnswer(docs, question) });
    }

    try {
      const client = new OpenAI({ apiKey: key });
      const context = docs.map((doc, i) => `[${i + 1}] ${doc.title}\n${doc.content.slice(0, 8000)}`).join('\n\n---\n\n').slice(0, 40000);
      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini', temperature: 0.1,
        messages: [
          { role: 'system', content: 'You are Policy Intelligence Assistant, an employee policy assistant. Answer only using the supplied policy documents. If they do not contain the answer, clearly say so and recommend asking People Operations. Never invent rules or provide legal advice. Refer to source markers like [1]. Keep responses direct and practical.' },
          { role: 'user', content: `POLICY DOCUMENTS:\n${context}\n\nQUESTION:\n${question}` },
        ],
      });
      const answer = completion.choices[0]?.message?.content?.trim() || 'The available policy text did not produce an answer. Please check with People Operations.';
      const cited = [...answer.matchAll(/\[(\d+)\]/g)].map(match => Number(match[1]) - 1).filter(i => i >= 0 && i < docs.length);
      const sourceIndexes = [...new Set(cited)];
      const sources = sourceIndexes.map(i => ({ id: docs[i].id, title: docs[i].title }));
      return NextResponse.json({ mode: 'ai', answer, sources });
    } catch (error) {
      console.error('OpenAI answer generation failed; returning retrieved policy text:', error);
      return NextResponse.json({ mode: 'retrieval', ...buildRetrievalAnswer(docs, question), notice: 'Generated answers are unavailable; this response shows matching policy text.' });
    }
  } catch (error) {
    console.error('Policy answer request failed:', error);
    return NextResponse.json({ error: 'The answer service is temporarily unavailable. Please try again.' }, { status: 500 });
  }
}

