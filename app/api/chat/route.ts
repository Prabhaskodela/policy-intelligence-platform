import { NextResponse } from 'next/server';
import OpenAI from 'openai';
import { authenticatedClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const maxDuration = 30;

type Policy = { id: string; title: string; content: string; rank: number };
type PolicyRule = { id: string; title: string; text: string; doc: Policy; score: number };
const stopWords = new Set(['how','what','when','where','which','who','why','many','much','can','could','would','should','will','shall','may','might','must','have','has','had','does','did','doing','are','was','were','been','being','the','and','but','for','from','with','about','into','onto','over','under','this','that','these','those','there','here','their','they','them','your','our','its','his','her','you','i','we','me','my','a','an','to','of','in','on','at','by','as','is','it','be','do','or']);
const synonyms: Record<string,string> = { leaves:'leave', days:'day', weeks:'week', months:'month', hours:'hour', policies:'policy', carry:'carryover' };
const terms = (value: string) => (value.toLowerCase().match(/[a-z0-9]+/g) || [])
  .filter(word => word.length > 2 && !stopWords.has(word))
  .map(word => synonyms[word] || word);

function buildRetrievalAnswer(docs: Policy[], question: string) {
  const words = terms(question);
  const rules: PolicyRule[] = docs.flatMap(doc => {
    const content = doc.content.replace(/\\n/g, '\n');
    const matches = [...content.matchAll(/^###\s+([A-Z]+-\d{2})\s+[—–-]\s+(.+)$/gm)];
    return matches.map((match, index) => {
      const start = (match.index || 0) + match[0].length;
      const end = matches[index + 1]?.index ?? content.length;
      const text = content.slice(start, end).trim().replace(/\s+/g, ' ');
      const searchable = `${match[1]} ${match[2]} ${text}`.toLowerCase();
      return { id: match[1], title: match[2].trim(), text, doc, score: words.reduce((n, word) => n + (searchable.includes(word) ? 1 : 0), 0) };
    });
  }).filter(rule => rule.text && rule.score > 0).sort((a,b)=>b.score-a.score).slice(0,4);
  const selected = rules.length ? rules : docs.flatMap(doc => doc.content.replace(/\\n/g, '\n').split(/(?<=[.!?])\s+/).map(text => ({ text: text.trim(), doc, score: words.filter(word => text.toLowerCase().includes(word)).length })))
    .filter(item => item.text.length > 0).sort((a,b)=>b.score-a.score).slice(0,3);
  const ruleRefs = rules.map(rule => rule.id);
  const answer = selected.length
    ? `## Answer\n${rules.length ? rules[0].text : selected[0].text}\n\n## Explanation\n${rules.length > 1 ? rules.slice(1,3).map(rule => `- ${rule.text}`).join('\n') : 'The response above is quoted from the matching policy text. Check the cited source for scope, eligibility, and any applicable exceptions.'}\n\n## Applicable rules\n${rules.length ? rules.map(rule => `- **${rule.id} — ${rule.title}** (${rule.doc.title})`).join('\n') : 'No numbered rule was present in the matching text.'}`
    : 'No matching policy text was found in the documents available to your account. Check the shared library or contact People Operations.';
  const sourceDocs = rules.length ? rules.map(rule => rule.doc) : selected.map(item => item.doc);
  const sources = [...new Map(sourceDocs.map(doc => [doc.id, { id: doc.id, title: doc.title, ruleRefs: ruleRefs.filter(ruleId => rules.some(rule => rule.id === ruleId && rule.doc.id === doc.id)) }])).values()];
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
          { role: 'system', content: 'You are a workplace policy assistant. Use only the supplied fictional or organizational policy text; never invent eligibility, amounts, deadlines, exceptions, or legal rights. If the documents do not answer the question, say so plainly and suggest People Operations. Return concise Markdown with exactly these sections: ## Answer (direct answer), ## Explanation (scope, conditions, and practical implications), ## Applicable rules (cite exact rule IDs such as [LEAVE-05]), and ## Sources (cite supplied document markers such as [1]). Every factual statement must have a rule ID and source marker. Do not cite a rule that is not present in the supplied text.' },
          { role: 'user', content: `POLICY DOCUMENTS:\n${context}\n\nQUESTION:\n${question}` },
        ],
      });
      const answer = completion.choices[0]?.message?.content?.trim() || 'The available policy text did not produce an answer. Please check with People Operations.';
      const cited = [...answer.matchAll(/\[(\d+)\]/g)].map(match => Number(match[1]) - 1).filter(i => i >= 0 && i < docs.length);
      const citedRules = [...new Set([...answer.matchAll(/\[([A-Z]+-\d{2})\]/g)].map(match => match[1]))];
      const sourceIndexes = [...new Set(cited.length ? cited : docs.map((doc, index) => citedRules.some(ruleId => doc.content.includes(ruleId)) ? index : -1).filter(index => index >= 0))];
      const sources = sourceIndexes.map(i => ({ id: docs[i].id, title: docs[i].title, ruleRefs: citedRules.filter(ruleId => docs[i].content.includes(ruleId)) }));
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

