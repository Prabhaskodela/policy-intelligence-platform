'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Activity, AlertCircle, ArrowRight, ArrowUp, BookOpen, Check, CircleHelp, Clock3, FileText, FileUp, Headphones, LayoutDashboard, LockKeyhole, LogOut, MoreHorizontal, Plus, Search, ShieldCheck, Sparkles, Trash2, Users, X } from 'lucide-react';
import { createSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import type { Session, SupabaseClient } from '@supabase/supabase-js';

type Profile = { id: string; display_name: string; role: 'owner' | 'collaborator' };
type Policy = { id: string; title: string; document_type: string; content: string; storage_path: string | null; file_size: number; created_by: string | null; created_at: string };
type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string; sources: {id:string;title:string;ruleRefs?:string[]}[]; answer_mode: 'ai'|'retrieval'|null; created_at: string };
const examplePrompts = ['How much annual leave can I carry over?', 'What are our core collaboration hours?', 'How should I report a workplace concern?'];
const dateLabel = (v: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(v));
const sizeLabel = (v: number) => v > 1024 * 1024 ? `${(v / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;

export default function Home() {
  const [session, setSession] = useState<Session|null>(null);
  const [profile, setProfile] = useState<Profile|null>(null);
  const [members, setMembers] = useState<Profile[]>([]);
  const [docs, setDocs] = useState<Policy[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [section, setSection] = useState<'overview'|'assistant'|'knowledge'|'people'>('overview');
  const [query, setQuery] = useState('');
  const [input, setInput] = useState('');
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState('');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [authMode, setAuthMode] = useState<'signin'|'signup'>('signin');
  const [authName, setAuthName] = useState('Deva');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [fileBusy, setFileBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const configured = isSupabaseConfigured();
  const supabase = useMemo(() => configured ? createSupabaseClient() : null, [configured]);
  const title = section === 'overview' ? 'Intelligence Overview' : section === 'assistant' ? 'Policy Intelligence' : section === 'knowledge' ? 'Policy Knowledge Base' : 'People & Access';

  const loadWorkspace = useCallback(async (client: SupabaseClient, userId: string) => {
    const [profileResult, docsResult, chatResult] = await Promise.all([
      client.from('profiles').select('id,display_name,role').order('created_at'),
      client.from('documents').select('id,title,document_type,content,storage_path,file_size,created_by,created_at').order('created_at', {ascending:false}),
      client.from('chat_messages').select('id,role,content,sources,answer_mode,created_at').eq('user_id',userId).order('created_at',{ascending:true}).limit(60),
    ]);
    if (profileResult.error) throw profileResult.error;
    if (docsResult.error) throw docsResult.error;
    if (chatResult.error) throw chatResult.error;
    const profiles=(profileResult.data||[]) as Profile[];
    setMembers(profiles); setProfile(profiles.find(p=>p.id===userId)||null); setDocs((docsResult.data||[]) as Policy[]); setMessages((chatResult.data||[]) as ChatMessage[]);
  }, []);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    let alive = true;
    supabase.auth.getSession().then(({data}) => { if (alive) { setSession(data.session); setAuthReady(true); } });
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event,next) => { setSession(next); setProfile(null); setDocs([]); setMessages([]); });
    return () => { alive=false; subscription.unsubscribe(); };
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !session?.user) return;
    let alive = true;
    loadWorkspace(supabase,session.user.id).catch(err => setToast(err.message || 'Could not load the shared workspace.'));
    const channel = supabase.channel('policy-intelligence-workspace-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'documents'},() => { if(alive) loadWorkspace(supabase,session.user.id).catch(()=>{}); })
      .on('postgres_changes',{event:'*',schema:'public',table:'profiles'},() => { if(alive) loadWorkspace(supabase,session.user.id).catch(()=>{}); })
      .on('postgres_changes',{event:'*',schema:'public',table:'chat_messages',filter:`user_id=eq.${session.user.id}`},() => { if(alive) supabase.from('chat_messages').select('id,role,content,sources,answer_mode,created_at').eq('user_id',session.user.id).order('created_at').limit(60).then(({data})=>{if(alive&&data)setMessages(data as ChatMessage[]);}); })
      .subscribe();
    return () => { alive=false; supabase.removeChannel(channel); };
  }, [supabase,session?.user?.id,loadWorkspace]);

  useEffect(() => { bottomRef.current?.scrollIntoView({behavior:'smooth'}); }, [messages,loading]);
  useEffect(() => { if(!toast)return; const id=setTimeout(()=>setToast(''),4500); return ()=>clearTimeout(id); }, [toast]);
  const filteredDocs = useMemo(()=>docs.filter(d=>d.title.toLowerCase().includes(query.toLowerCase())),[docs,query]);

  async function authenticate(e: FormEvent) {
    e.preventDefault(); if(!supabase)return; setLoading(true);
    try {
      if(authMode==='signup') {
        const {data,error}=await supabase.auth.signUp({email:authEmail,password:authPassword,options:{data:{display_name:authName.trim()||'Team member'}}});
        if(error)throw error;
        if(!data.session) setToast('Check your email to confirm your account, then sign in. The first account becomes the workspace owner.');
        else setToast('Account created. Your role is assigned securely by the workspace database.');
      } else {const {error}=await supabase.auth.signInWithPassword({email:authEmail,password:authPassword});if(error)throw error;}
    } catch(err){setToast(err instanceof Error?err.message:'Could not authenticate.');} finally {setLoading(false);}
  }

  async function uploadFiles(list: FileList|null) {
    if(!list?.length)return;
    if(!supabase||!session){setToast('Your session has expired. Sign in again before uploading.');return;}
    if(!profile){setToast('Your workspace profile is missing. Run the profile repair SQL from supabase/schema.sql, then refresh and sign in again.');return;}
    setFileBusy(true);
    try {
      for(const file of Array.from(list)) {
        const ext=file.name.split('.').pop()?.toLowerCase()||'';
        if(!['pdf','txt','md','markdown'].includes(ext))throw new Error(`${file.name}: choose a PDF, TXT, or Markdown file.`);
        if(file.size>4*1024*1024)throw new Error(`${file.name}: files must be under 4 MB.`);
        let content='';
        if(ext==='pdf') {
          const form=new FormData(); form.set('file',file);
          const response=await fetch('/api/extract',{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`},body:form});
          const result=await response.json(); if(!response.ok)throw new Error(result.error||'PDF extraction failed.'); content=result.text;
        } else content=await file.text();
        if(!content.trim())throw new Error(`${file.name}: no readable text found.`);
        const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100);
        const path=`${session.user.id}/${crypto.randomUUID()}-${safeName}`;
        const contentType=ext==='pdf'?'application/pdf':ext==='txt'?'text/plain':'text/markdown';
        const {error:storageError}=await supabase.storage.from('policy-documents').upload(path,file,{contentType,upsert:false});
        if(storageError)throw new Error(`Storage upload failed: ${storageError.message}`);
        const {data,error:insertError}=await supabase.from('documents').insert({title:file.name,document_type:ext==='pdf'?'PDF':'POLICY',content:content.slice(0,40000),storage_path:path,file_size:file.size,created_by:session.user.id}).select().single();
        if(insertError){const cleanup=await supabase.storage.from('policy-documents').remove([path]);throw new Error(`The file reached private storage, but its policy record could not be saved: ${insertError.message}${cleanup.error?` (Storage cleanup also failed: ${cleanup.error.message})`:''}`);}
        setDocs(prev=>[data as Policy,...prev]);
      }
      setToast('Policy documents uploaded and shared with your workspace.');
    } catch(err){setToast(err instanceof Error?err.message:'Upload failed.');}
    finally{setFileBusy(false);if(fileRef.current)fileRef.current.value='';}
  }

  async function deleteDoc(doc:Policy) {
    if(!supabase||profile?.role!=='owner')return;
    if(!window.confirm(`Remove “${doc.title}” from the shared policy library?`))return;
    setLoading(true);
    try { const {error}=await supabase.from('documents').delete().eq('id',doc.id);if(error)throw error;
      if(doc.storage_path)await supabase.storage.from('policy-documents').remove([doc.storage_path]);
      setDocs(prev=>prev.filter(d=>d.id!==doc.id));setToast('Document removed from the shared library.');
    } catch(err){setToast(err instanceof Error?err.message:'Could not remove this document.');}finally{setLoading(false);}
  }

  async function openDocument(doc:Policy) {
    if(!supabase||!doc.storage_path){setToast('This synthetic example is stored as text and has no original file.');return;}
    const {data,error}=await supabase.storage.from('policy-documents').createSignedUrl(doc.storage_path,60);
    if(error){setToast(error.message);return;}
    window.open(data.signedUrl,'_blank','noopener,noreferrer');
  }

  async function ask(raw=input) {
    const question=raw.trim(); if(!supabase||!session||!question||loading)return; setInput('');setSection('assistant');setLoading(true);
    const userRow={user_id:session.user.id,role:'user',content:question,sources:[],answer_mode:null};
    try {
      const {error:saveQuestionError}=await supabase.from('chat_messages').insert(userRow);if(saveQuestionError)throw saveQuestionError;
      const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({question})});
      const result=await response.json();if(!response.ok)throw new Error(result.error||'The assistant could not answer.');
      const {error:saveAnswerError}=await supabase.from('chat_messages').insert({user_id:session.user.id,role:'assistant',content:result.answer,sources:result.sources||[],answer_mode:result.mode});if(saveAnswerError)throw saveAnswerError;
    } catch(err){setToast(err instanceof Error?err.message:'The assistant could not answer.');}
    finally{setLoading(false);supabase.from('chat_messages').select('id,role,content,sources,answer_mode,created_at').eq('user_id',session.user.id).order('created_at').limit(60).then(({data})=>{if(data)setMessages(data as ChatMessage[]);});}
  }

  async function clearChat(){if(!supabase||!session)return;const {error}=await supabase.from('chat_messages').delete().eq('user_id',session.user.id);if(error)setToast(error.message);else setMessages([]);}
  async function signOut(){if(supabase)await supabase.auth.signOut();}

  if(!configured) return <main className="setup-screen"><div className="setup-card"><Brand/><div className="eyebrow"><span className="eyebrow-line"/> LIVE WORKSPACE SETUP</div><h1>Connect your workspace.</h1><p>This build uses Supabase for real authentication, shared policy storage, role enforcement, and live updates. Connect a project to start using it.</p><ol><li>Create a free Supabase project.</li><li>Run <code>supabase/schema.sql</code> in its SQL Editor.</li><li>Copy the Project URL and anon key into <code>.env.local</code>.</li><li>Restart the app and create the first account for Deva.</li></ol><button className="button primary" onClick={()=>window.open('https://supabase.com/dashboard','_blank','noopener,noreferrer')}>Open Supabase <ArrowRight size={15}/></button><p className="setup-foot">Never add a service-role key to a public or NEXT_PUBLIC environment variable.</p></div></main>;

  if(!authReady) return <main className="setup-screen"><div className="loading-card"><Brand/><div className="typing"><i/><i/><i/></div><p>Connecting to PeopleOps workspace…</p></div></main>;
  if(!session) return <main className="setup-screen"><div className="auth-card"><Brand/><div className="eyebrow"><span className="eyebrow-line"/> PEOPLEOPS POLICY INTELLIGENCE</div><h1>{authMode==='signin'?'Welcome back.':'Create your workspace access.'}</h1><p>{authMode==='signin'?'Sign in to your secure policy workspace.':'The first account becomes workspace owner. Create Deva’s account first, then invite Jai by having Jai sign up.'}</p><form onSubmit={authenticate}>{authMode==='signup'&&<label>Display name<input value={authName} onChange={e=>setAuthName(e.target.value)} required autoComplete="name"/></label>}<label>Work email<input type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} required autoComplete="email"/></label><label>Password<input type="password" minLength={8} value={authPassword} onChange={e=>setAuthPassword(e.target.value)} required autoComplete={authMode==='signin'?'current-password':'new-password'}/></label><button className="button primary auth-submit" disabled={loading}>{loading?'Please wait…':authMode==='signin'?'Sign in securely':'Create account'} <ArrowRight size={15}/></button></form><div className="auth-switch">{authMode==='signin'?'New to PeopleOps?':'Already have access?'} <button onClick={()=>setAuthMode(authMode==='signin'?'signup':'signin')}>{authMode==='signin'?'Create account':'Sign in'}</button></div><div className="auth-secure"><LockKeyhole size={12}/> Protected by Supabase Auth and database access policies</div></div>{toast&&<Toast message={toast} onClose={()=>setToast('')}/>}</main>;

  const navigation=<><div className="nav-label">WORKSPACE</div><NavButton active={section==='overview'} icon={<LayoutDashboard size={17}/>} label="Intelligence Overview" onClick={()=>setSection('overview')}/><NavButton active={section==='assistant'} icon={<Sparkles size={17}/>} label="Policy Intelligence" badge="AI" onClick={()=>setSection('assistant')}/><NavButton active={section==='knowledge'} icon={<BookOpen size={17}/>} label="Knowledge Base" onClick={()=>setSection('knowledge')}/><NavButton active={section==='people'} icon={<Users size={17}/>} label="People & Access" onClick={()=>setSection('people')}/><div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><Headphones size={16}/></div><div><b>Need a hand?</b><span>Workspace support</span></div><CircleHelp size={15}/></div><button className="nav-item settings" onClick={()=>setToast('Workspace settings are managed in Supabase project settings.')}><ShieldCheck size={17}/> Security &amp; access</button><div className="profile"><div className={`avatar ${profile?.role==='owner'?'owner':'worker'}`}>{(profile?.display_name||'U').slice(0,1).toUpperCase()}</div><div className="profile-copy"><b>{profile?.display_name||session.user.email}</b><span>{profile?.role==='owner'?'Workspace owner':'Collaborator'}</span></div><button className="icon-btn signout" title="Sign out" onClick={signOut}><LogOut size={16}/></button></div></div></>;

  return <main className="app-shell"><aside className={`sidebar ${mobileMenu?'mobile-open':''}`}><div className="brand"><Brand/><button className="mobile-close" onClick={()=>setMobileMenu(false)} aria-label="Close menu"><X size={18}/></button></div><div className="workspace-select"><div className="workspace-symbol">S</div><div><b>PeopleOps</b><span>Shared live workspace</span></div><span className="realtime-dot" title="Live updates"/></div>{navigation}<div className="sidebar-foot"><span className="status-dot"/> Live database connected <span className="version">v1.1</span></div></aside>{mobileMenu&&<button className="scrim" onClick={()=>setMobileMenu(false)} aria-label="Close navigation"/>}
    <section className="main-area"><header className="topbar"><div className="top-left"><button className="mobile-menu" onClick={()=>setMobileMenu(true)} aria-label="Open navigation"><MoreHorizontal size={19}/></button><div className="breadcrumbs"><span>Workspace</span><span className="slash">/</span><b>{title}</b></div></div><div className="top-actions"><div className="searchbox"><Search size={15}/><input placeholder="Search policies..." value={query} onChange={e=>{setQuery(e.target.value);if(section!=='knowledge')setSection('knowledge');}}/><kbd>⌘ K</kbd></div><button className="icon-btn" aria-label="Help" onClick={()=>setToast('Ask a workspace owner if you need access support.')}><CircleHelp size={18}/></button><button className="top-avatar">{(profile?.display_name||'U').slice(0,1).toUpperCase()}<span className="online-dot"/></button></div></header>
    <div className="content"><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> PEOPLE OPERATIONS · LIVE WORKSPACE</div><h1>{title}</h1><p>{section==='assistant'?'Source-grounded answers from your team’s policy library.':section==='knowledge'?'Manage shared documents that power trusted answers.':section==='people'?'Real workspace members and role based access.':'A live view of your people policy workspace.'}</p></div><div className="heading-actions"><span className="secure-tag"><ShieldCheck size={14}/> RLS protected</span><button className="button primary" disabled={fileBusy} onClick={()=>fileRef.current?.click()}><Plus size={16}/>{fileBusy?'Uploading…':'Add documents'}</button><input ref={fileRef} type="file" hidden multiple accept=".pdf,.txt,.md,.markdown" onChange={e=>uploadFiles(e.target.files)}/></div></div>
    {section==='overview'&&<><div className="welcome-row"><div className="welcome-copy"><div className="welcome-spark"><Sparkles size={14}/></div><div><h2>A better way to find clarity.</h2><p>Ask about workplace policies and get answers connected to shared documents.</p></div></div><button className="welcome-link" onClick={()=>setSection('assistant')}>Ask Policy Assistant <ArrowRight size={15}/></button></div><div className="metrics"><Metric icon={<FileText size={17}/>} label="Knowledge documents" value={String(docs.length)} change="Shared policy library" tone="violet"/><Metric icon={<Users size={17}/>} label="Workspace members" value="Live" change="Role based access" tone="blue"/><Metric icon={<Activity size={17}/>} label="Workspace status" value="Healthy" change="Realtime sync connected" tone="green"/><Metric icon={<Clock3 size={17}/>} label="Last policy added" value={docs[0]?dateLabel(docs[0].created_at):'—'} change="Latest library activity" tone="amber"/></div><div className="overview-grid"><div className="panel recent-panel"><div className="panel-head"><div><h3>Policy library</h3><p>Shared documents available to your team</p></div><button className="text-link" onClick={()=>setSection('knowledge')}>Open library <ArrowRight size={14}/></button></div><div className="doc-list">{docs.slice(0,5).map(d=><DocRow key={d.id} doc={d} owner={profile?.role==='owner'} onDelete={()=>deleteDoc(d)}/>)}{docs.length===0&&<Empty title="Your policy library is ready" text="Upload your first policy to make it searchable for your team." action="Add document" onClick={()=>fileRef.current?.click()}/>}</div></div><div className="panel ask-panel"><div className="assistant-heading"><div className="assistant-orb"><Sparkles size={18}/></div><div><h3>Ask Policy Assistant</h3><span><i className="live-dot"/> Connected to {docs.length} documents</span></div><span className="beta-pill">POLICY AI</span></div><p className="ask-intro">What would you like to know about your workplace policies?</p><div className="suggestion-list">{examplePrompts.map(s=><button key={s} onClick={()=>ask(s)}>{s}<ArrowRight size={14}/></button>)}</div><form className="ask-input" onSubmit={e=>{e.preventDefault();ask();}}><input value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask a policy question..."/><button aria-label="Send question" disabled={!input.trim()||loading}><ArrowUp size={17}/></button></form><div className="powered"><LockKeyhole size={12}/> Answers grounded in shared policy documents</div></div><div className="panel insight-panel"><div className="insight-top"><div className="insight-icon"><Activity size={18}/></div><span className="subtle-label">LIVE WORKSPACE</span><span className="realtime-dot"/></div><h3>Your policy library is in sync.</h3><p>Updates appear for signed-in teammates as they happen.</p><div className="insight-foot"><span><span className="status-dot"/> Secure database connected</span><button onClick={()=>setSection('knowledge')}>Manage library <ArrowRight size={13}/></button></div></div></div></>}
    {section==='assistant'&&<div className="assistant-layout"><div className="chat-panel"><div className="chat-head"><div className="assistant-orb"><Sparkles size={18}/></div><div><h3>Policy Intelligence Assistant</h3><span><i className="live-dot"/> Source grounded · {docs.length} policy documents</span></div><button className="icon-btn" onClick={clearChat} aria-label="Clear conversation"><Trash2 size={16}/></button></div><div className="chat-messages">{messages.length===0&&<div className="chat-empty"><div className="assistant-orb"><Sparkles size={18}/></div><h3>What would you like to know?</h3><p>Ask a question about the policies in your shared workspace.</p><div>{examplePrompts.map(q=><button key={q} onClick={()=>ask(q)}>{q}<ArrowRight size={13}/></button>)}</div></div>}{messages.map(m=><MessageRow key={m.id} message={m} name={profile?.display_name||'You'}/>)}{loading&&<div className="message assistant"><div className="message-avatar assistant"><Sparkles size={15}/></div><div className="message-body"><span className="message-name">PeopleOps <i>· checking policy sources</i></span><div className="typing"><i/><i/><i/></div></div></div>}<div ref={bottomRef}/></div><form className="chat-compose" onSubmit={e=>{e.preventDefault();ask();}}><textarea value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask a question about your policies..." rows={2} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();ask();}}}/><div className="compose-bottom"><span><LockKeyhole size={12}/> Your private conversation is saved to your account</span><button className="button primary send-btn" disabled={!input.trim()||loading}>Send <ArrowUp size={15}/></button></div></form></div><aside className="chat-aside"><div className="panel side-card"><div className="side-card-head"><div className="side-icon"><BookOpen size={16}/></div><h3>Knowledge sources</h3></div><p>Shared policies available to inform your answers.</p>{docs.slice(0,6).map(d=><div className="source-row" key={d.id}><FileText size={15}/><span>{d.title}</span><Check size={14} className="source-check"/></div>)}<button className="text-link side-link" onClick={()=>setSection('knowledge')}>Manage library <ArrowRight size={13}/></button></div><div className="trust-note"><ShieldCheck size={16}/><span><b>Grounded in workspace content</b><br/>AI answers use policy documents. Without an API key, matching excerpts are returned directly.</span></div><div className="panel prompt-card"><h3>Try asking</h3>{examplePrompts.map(q=><button key={q} onClick={()=>ask(q)}>{q}<ArrowRight size={13}/></button>)}</div></aside></div>}
    {section==='knowledge'&&<div className="panel library-panel"><div className="panel-head library-heading"><div><h3>Shared policy library</h3><p>{docs.length} documents · changes sync live with workspace members</p></div><button className="button primary" disabled={fileBusy} onClick={()=>fileRef.current?.click()}><FileUp size={16}/>{fileBusy?'Uploading…':'Upload documents'}</button></div><div className="library-toolbar"><div className="library-search"><Search size={15}/><input placeholder="Search documents..." value={query} onChange={e=>setQuery(e.target.value)}/></div><span className="library-count">{filteredDocs.length} of {docs.length} files</span></div>{filteredDocs.length?<div className="library-table"><div className="table-header"><span>DOCUMENT</span><span>TYPE</span><span>FILE SIZE</span><span>ADDED</span><span/></div>{filteredDocs.map(d=><div className="table-row" key={d.id}><button className="table-name document-open" onClick={()=>openDocument(d)} title={d.storage_path?'Open private source file':'Synthetic example policy text'}><div className="file-icon"><FileText size={17}/></div><div><b>{d.title}</b><span>{d.storage_path?'Open original file':'Synthetic example · stored as searchable text'}</span></div></button><span className="type-tag">{d.document_type}</span><span className="table-muted">{sizeLabel(d.file_size)}</span><span className="table-muted">{dateLabel(d.created_at)}</span>{profile?.role==='owner'?<button className="row-action" aria-label={`Remove ${d.title}`} onClick={()=>deleteDoc(d)}><Trash2 size={15}/></button>:<span className="member-lock"><LockKeyhole size={13}/></span>}</div>)}</div>:<Empty title={query?'No documents found':'Your shared library is empty'} text={query?'Try a different search.':'Upload an approved policy file to begin.'} action="Upload policy" onClick={()=>fileRef.current?.click()}/>}<div className="upload-note"><LockKeyhole size={13}/> Private storage · PDF, TXT, Markdown · 4 MB limit · only the workspace owner can remove files</div></div>}
    {section==='people'&&<div className="people-grid"><div className="panel members-panel"><div className="panel-head"><div><h3>Workspace members</h3><p>{members.length} authenticated member{members.length===1?'':'s'}</p></div><span className="role-pill">{profile?.role==='owner'?'OWNER ACCOUNT':'COLLABORATOR'}</span></div>{members.map(member=><Member key={member.id} profile={member}/>)}<div className="member-invite"><h3>Add Jai as a collaborator</h3><p>Share the workspace link. Jai can create an account from the sign-in screen; the database assigns collaborator access automatically.</p><button className="button secondary" onClick={async()=>{try{await navigator.clipboard.writeText(window.location.origin);setToast('Workspace link copied. Jai can sign up from this address.');}catch{setToast(window.location.origin);}}}><Users size={15}/> Copy workspace link</button></div></div><div className="panel roles-panel"><div className="side-card-head"><div className="side-icon"><ShieldCheck size={16}/></div><h3>Access roles</h3></div><p>Permissions are checked by database row policies.</p><div className="role-detail"><div><b>Workspace owner</b><span>Upload and remove shared policy documents.</span></div><LockKeyhole size={15}/></div><div className="role-detail"><div><b>Collaborator</b><span>Ask policy questions and view the library.</span></div><Users size={15}/></div><div className="owner-note">The first registered account becomes owner. Other accounts are collaborators. Role selection is enforced by Supabase Row Level Security.</div></div><div className="panel access-panel"><div className="side-card-head"><div className="side-icon green-icon"><Activity size={16}/></div><h3>Live workspace</h3></div><p>Policy changes sync between signed-in browsers. Conversation history stays private to each member.</p><div className="security-status"><span className="status-dot"/> Database connected <span>Realtime active</span></div></div></div>}
    <footer className="footer"><span>© 2026 Policy Intelligence Platform</span><span><span className="status-dot"/> Supabase secured <span className="footer-sep">·</span> Synthetic policy examples</span></footer></div></section>{toast&&<Toast message={toast} onClose={()=>setToast('')}/>}</main>;
}

function Brand(){return <div className="brand-lockup"><div className="brand-mark"><span/></div><div><strong>POLICY</strong><small>POLICY INTELLIGENCE</small></div></div>}
function NavButton({active,icon,label,badge,onClick}:{active:boolean;icon:ReactNode;label:string;badge?:string;onClick:()=>void}){return <button className={`nav-item ${active?'active':''}`} onClick={onClick}>{icon}{label}{badge&&<span className="nav-badge">{badge}</span>}</button>}
function Metric({icon,label,value,change,tone}:{icon:ReactNode;label:string;value:string;change:string;tone:string}){return <div className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}>{icon}</span></div><div className="metric-value">{value}</div><div className="metric-change">{change}</div></div>}
function DocRow({doc,owner,onDelete}:{doc:Policy;owner:boolean;onDelete:()=>void}){return <div className="doc-row"><div className="file-icon"><FileText size={17}/></div><div className="doc-name"><b>{doc.title}</b><span>Added {dateLabel(doc.created_at)} <i>·</i> {sizeLabel(doc.file_size)}</span></div><span className="type-tag">{doc.document_type}</span>{owner&&<button className="row-action" title="Remove document" onClick={onDelete}><MoreHorizontal size={17}/></button>}</div>}
function MessageRow({message,name}:{message:ChatMessage;name:string}){const assistant=message.role==='assistant';return <div className={`message ${message.role}`}><div className={`message-avatar ${message.role}`}>{assistant?<Sparkles size={15}/>:name.slice(0,1).toUpperCase()}</div><div className="message-body"><span className="message-name">{assistant?'PeopleOps':name}<i> · {assistant?(message.answer_mode==='ai'?'Policy assistant':'Source retrieval'):'You'}</i></span><div className={`message-text ${assistant?'answer-content':''}`}>{message.content.split('\n').filter(line=>line.trim()).map((line,i)=>line.startsWith('## ')?<h4 key={i}>{line.slice(3)}</h4>:line.startsWith('- ')?<div className="answer-bullet" key={i}><span>•</span><span>{formatInline(line.slice(2))}</span></div>:<p key={i}>{formatInline(line)}</p>)}</div>{message.sources?.length>0&&<div className="citations"><span>Sources</span>{message.sources.map(source=><span className="citation" key={source.id}><FileText size={12}/>{source.title}{source.ruleRefs?.length?` · ${source.ruleRefs.join(', ')}`:''}</span>)}</div>}</div></div>}
function formatInline(value:string){return value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,index)=>part.startsWith('**')&&part.endsWith('**')?<strong key={index}>{part.slice(2,-2)}</strong>:part.startsWith('`')&&part.endsWith('`')?<code key={index}>{part.slice(1,-1)}</code>:part)}
function Member({profile}:{profile:Profile}){return <div className="member-row"><div className={`avatar ${profile.role==='owner'?'owner':'worker'}`}>{profile.display_name.slice(0,1).toUpperCase()}</div><div className="member-copy"><b>{profile.display_name}</b><span>Authenticated workspace member</span></div><span className={`role-pill ${profile.role==='owner'?'owner-pill':''}`}>{profile.role.toUpperCase()}</span><span className="member-status">Active</span></div>}
function Empty({title,text,action,onClick}:{title:string;text:string;action:string;onClick:()=>void}){return <div className="empty-state"><div><BookOpen size={22}/></div><h3>{title}</h3><p>{text}</p><button className="button secondary" onClick={onClick}><Plus size={15}/>{action}</button></div>}
function Toast({message,onClose}:{message:string;onClose:()=>void}){const failed=/(failed|missing|expired|could not|cannot|only the workspace|not configured|error|no readable)/i.test(message);return <div className={`toast ${failed?'toast-error':''}`}>{failed?<AlertCircle size={15}/>:<Check size={15}/>}<span>{message}</span><button onClick={onClose} aria-label="Dismiss"><X size={14}/></button></div>}

