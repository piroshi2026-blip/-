import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { AiRanking } from '../components/AiRanking'
import { ForecastPanel } from '../components/ForecastPanel'
import { JudgmentBox } from '../components/JudgmentBox'
import { answersOf, judgePlan } from '../lib/judge/rules'
import { loadAiSummaries, loadHumanVotes, loadRecentJudgments, type AiSummary, type HumanVotes, type PublicJudgment } from '../lib/publicForecast'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient'

const PLAN_TEXT = {
  fact: '📅 判定日以降に、公式発表や報道で結果を確定します',
  ai_then_fact: '🤖 結果が出るのは先なので、締切時にAIが判定してポイントを精算します。本当の結果は後日「答え合わせ」で発表します',
  opinion: '🗳️ 正解のない問いです。締切後に論点を公開し、ポイントは返却します',
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<'home' | 'ranking' | 'mypage' | 'info' | 'submit'>('home')
  const [session, setSession] = useState<any>(null)
  const [profile, setProfile] = useState<any>(null)
  const [markets, setMarkets] = useState<any[]>([])
  const [ranking, setRanking] = useState<any[]>([])
  const [myBets, setMyBets] = useState<any[]>([])
  const [dbCategories, setDbCategories] = useState<any[]>([{ name: 'すべて' }])
  const [config, setConfig] = useState<any>({ site_title: 'ヨソる', site_description: '', admin_message: '', show_ranking: true, share_text_base: '「{title}」の「{option}」にヨソりました！' })

  const [showAuthModal, setShowAuthModal] = useState(false)
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [newUsername, setNewUsername] = useState(''); const [isEditingName, setIsEditingName] = useState(false)
  const [activeCategory, setActiveCategory] = useState('すべて')
  const [searchQuery, setSearchQuery] = useState('')

  /** 今の一覧がどのタブのものか。sortBy と違う間は読み込み中 */
  const [loadedTab, setLoadedTab] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<'new' | 'deadline' | 'popular' | 'results' | 'judging' | 'random'>('new')
  const [aiSummaries, setAiSummaries] = useState<Record<string, AiSummary>>({})
  const [humanVotes, setHumanVotes] = useState<HumanVotes>({})
  const [judgments, setJudgments] = useState<Record<string, PublicJudgment[]>>({})
  const [shakeTitle, setShakeTitle] = useState(false)

  const [voteAmount, setVoteAmount] = useState(100)
  const [selectedMarketId, setSelectedMarketId] = useState<number | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState<number | null>(null)
  const [justVoted, setJustVoted] = useState<any>(null)

  const [submitForm, setSubmitForm] = useState({ title: '', category: 'その他', optionsText: '', endDays: 7, description: '' })
  const [submitLoading, setSubmitLoading] = useState(false)
  const [submitDone, setSubmitDone] = useState(false)

  const categoryMeta: any = { 'こども': { color: '#f43f5e' }, '経済・投資': { color: '#3b82f6' }, 'エンタメ': { color: '#a855f7' }, 'スポーツ': { color: '#22c55e' }, '旅・生活': { color: '#f59e0b' }, 'ゲーム': { color: '#10b981' }, '恋愛': { color: '#ec4899' }, '芸術・デザイン': { color: '#8b5cf6' }, '自然・科学': { color: '#06b6d4' }, '政治・思想': { color: '#6366f1' }, 'その他': { color: '#6b7280' } }

  const fetchMarkets = useCallback(async () => {
    const getEffResDate = (m: any): Date => {
      if (m.resolution_date) return new Date(m.resolution_date)
      const d = new Date(m.end_date); d.setDate(d.getDate() + 21); return d
    }
    const [votes, recent] = await Promise.all([loadHumanVotes(), loadRecentJudgments(200)])
    const voterCount = (id: number) => Object.values(votes[id] ?? {}).reduce((a, b) => a + b, 0)
    const byMarket: Record<string, PublicJudgment[]> = {}
    for (const j of [...recent].reverse()) (byMarket[j.market_id] ??= []).push(j)

    const now = new Date().toISOString()
    const base = () => supabase.from('markets').select('*, market_options(*)')
    let rows: any[] = []
    if (sortBy === 'results') {
      const ids = [...new Set(recent.map(j => j.market_id))]
      const [judged, old] = await Promise.all([
        ids.length > 0 ? base().in('id', ids) : Promise.resolve({ data: [] as any[] }),
        base().eq('is_resolved', true).not('result_option_id', 'is', null).order('end_date', { ascending: false }).limit(50),
      ])
      rows = [
        ...(judged.data ?? []).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
        ...(old.data ?? []).filter(m => !ids.includes(m.id)),
      ]
    } else if (sortBy === 'judging') {
      const { data } = await base().eq('is_resolved', false).lte('end_date', now).order('end_date', { ascending: false }).limit(300)
      rows = (data ?? []).sort((a, b) => getEffResDate(a).getTime() - getEffResDate(b).getTime())
    } else {
      const { data } = await base().eq('is_resolved', false).gt('end_date', now).order('created_at', { ascending: false })
      rows = data ?? []
      if (sortBy === 'random') rows.sort(() => Math.random() - 0.5)
      else if (sortBy === 'deadline') rows.sort((a, b) => a.end_date.localeCompare(b.end_date))
      else if (sortBy === 'popular') rows.sort((a, b) => voterCount(b.id) - voterCount(a.id))
    }
    const ai = await loadAiSummaries(rows.map(m => m.id))
    // 判定待ちには、人かAIの票がある問いだけを出す
    if (sortBy === 'judging') rows = rows.filter(m => voterCount(m.id) > 0 || ai[m.id])
    setHumanVotes(votes)
    setAiSummaries(ai)
    setJudgments(byMarket)
    setMarkets(rows.map((m: any) => ({ ...m, market_options: m.market_options.sort((a: any, b: any) => a.id - b.id) })))
    setLoadedTab(sortBy)
  }, [sortBy])

  const initUserData = useCallback(async (userId: string) => {
    const { data: p } = await supabase.from('profiles').select('*').eq('id', userId).single()
    if (p) { setProfile(p); setNewUsername(p.username || ''); }
    const { data: b } = await supabase.from('bets').select('*, markets(title, is_resolved, result_option_id, extra_result_option_ids, total_pool, market_options(id, pool)), market_options(name)').eq('user_id', userId).order('created_at', { ascending: false })
    if (b) setMyBets(b)
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) return
    const init = async () => {
      const [cfgRes, catRes] = await Promise.all([supabase.from('site_config').select('*').single(), supabase.from('categories').select('*').order('display_order', { ascending: true })])
      if (cfgRes.data) setConfig(cfgRes.data)
      if (catRes.data) setDbCategories([{ name: 'すべて' }, ...catRes.data])
      const { data: { session: s } } = await supabase.auth.getSession()
      setSession(s); if (s) initUserData(s.user.id)
      fetchMarkets()
      const { data: r } = await supabase.from('profiles').select('*').eq('is_hidden_from_ranking', false).order('point_balance', { ascending: false }).limit(20)
      if (r) setRanking(r)
    }
    init()
    fetch('/api/track-view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: '/' }) }).catch(() => {})
    const { data: authListener } = supabase.auth.onAuthStateChange((_, s) => { 
      setSession(s); if (s) initUserData(s.user.id); else { setSession(null); setProfile(null); setMyBets([]); }
    })
    return () => authListener.subscription.unsubscribe()
  }, [sortBy, fetchMarkets, initUserData])

  const handleUpdateName = async () => {
    if (!profile) return
    const { error } = await supabase.from('profiles').update({ username: newUsername }).eq('id', profile.id)
    if (!error) { setIsEditingName(false); initUserData(profile.id); alert('名前を変更しました'); }
  }

  const handleVote = async () => {
    if (!session) { setShowAuthModal(true); return; }
    if (!selectedOptionId) return alert('先に「答え」の選択肢をひとつ選んでください！')
    const { error } = await supabase.rpc('place_bet', { market_id_input: selectedMarketId, option_id_input: selectedOptionId, amount_input: voteAmount })
    if (!error) {
      const m = markets.find(m => m.id === selectedMarketId); const o = m?.market_options.find((o: any) => o.id === selectedOptionId)
      setJustVoted({ title: m?.title, option: o?.name }); setSelectedMarketId(null); setSelectedOptionId(null); fetchMarkets(); initUserData(session.user.id)
    } else alert(error.message)
  }

  const handleSubmitQuestion = async () => {
    if (!session) { setShowAuthModal(true); return }
    if (!submitForm.title.trim()) return alert('タイトルを入力してください')
    const validOpts = submitForm.optionsText.split(',').map(s => s.trim()).filter(s => s)
    if (validOpts.length < 2) return alert('選択肢をカンマ区切りで2つ以上入力してください')
    setSubmitLoading(true)
    try {
      const { error } = await supabase.from('user_proposals').insert({
        user_id: session.user.id,
        title: submitForm.title.trim(),
        category: submitForm.category,
        options: validOpts,
        end_days: submitForm.endDays,
        description: submitForm.description.trim(),
        status: 'pending',
      })
      if (error) throw error
      setSubmitDone(true)
      setSubmitForm({ title: '', category: 'その他', optionsText: '', endDays: 7, description: '' })
    } catch (e) {
      alert('送信に失敗しました: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setSubmitLoading(false)
    }
  }

  if (!isSupabaseConfigured) {
    return (
      <div style={{ maxWidth: '500px', margin: '0 auto', padding: '40px 20px', fontFamily: 'sans-serif', minHeight: '100vh', background: '#f8fafc' }}>
        <h1 style={{ fontSize: '20px', fontWeight: 900, marginBottom: '16px' }}>Supabase の設定が必要です</h1>
        <p style={{ color: '#475569', lineHeight: 1.6, marginBottom: '12px' }}>
          プロジェクトルートに <code style={{ background: '#e2e8f0', padding: '2px 6px', borderRadius: '4px' }}>.env.local</code> を作成し、次の値を設定してください。
        </p>
        <pre style={{ background: '#1e293b', color: '#e2e8f0', padding: '16px', borderRadius: '12px', fontSize: '12px', overflow: 'auto' }}>
{`NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key`}
        </pre>
        <p style={{ color: '#64748b', fontSize: '13px', marginTop: '16px' }}>
          Supabase ダッシュボードの Project Settings → API から取得できます。設定後は開発サーバーを再起動してください。
        </p>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: '500px', margin: '0 auto', padding: '10px 10px 80px', fontFamily: 'sans-serif', background: '#f8fafc', minHeight: '100vh' }}>
      {justVoted && <div style={{position:'fixed', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.85)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:'20px', animation:'fadeIn 0.3s ease'}}>
        <div style={{background:'linear-gradient(135deg, #ffffff, #f0f9ff)', padding:'30px', borderRadius:'28px', textAlign:'center', width:'100%', maxWidth:'340px', boxShadow:'0 20px 60px rgba(0,0,0,0.3)', animation:'popIn 0.4s cubic-bezier(0.68,-0.55,0.27,1.55)'}}>
          <div style={{fontSize:'60px', marginBottom:'10px', animation:'bounceEmoji 0.6s ease'}}>🎯</div>
          <h3 style={{margin:'0 0 5px', fontSize:'24px', fontWeight:'900', background:'linear-gradient(135deg, #2563eb, #9333ea)', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent'}}>ヨソり完了！</h3>
          <p style={{fontSize:'13px', color:'#64748b', margin:'0 0 8px'}}>「{justVoted.option}」に予想しました</p>
          <div style={{fontSize:'11px', color:'#94a3b8', marginBottom:'20px'}}>結果発表をお楽しみに 🔮✨</div>
          <button onClick={() => { const text = config.share_text_base.replace('{title}', justVoted.title).replace('{option}', justVoted.option); window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(window.location.origin)}`, '_blank') }} style={{background:'linear-gradient(135deg, #1f2937, #374151)', color:'#fff', padding:'14px', borderRadius:'12px', width:'100%', fontWeight:'bold', border:'none', fontSize:'14px', marginBottom:'8px'}}>𝕏 に投稿する</button>
          <button onClick={() => setJustVoted(null)} style={{background:'none', border:'none', color:'#94a3b8', fontSize:'13px', padding:'8px'}}>閉じる</button>
        </div>
        <style>{`@keyframes fadeIn{from{opacity:0}to{opacity:1}} @keyframes popIn{from{transform:scale(0.5);opacity:0}to{transform:scale(1);opacity:1}} @keyframes bounceEmoji{0%,100%{transform:scale(1)}50%{transform:scale(1.3)}}`}</style>
      </div>}

      {showAuthModal && <div style={{position:'fixed', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.7)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:'20px'}}><div style={{background:'white', padding:'24px', borderRadius:'20px', width:'100%', maxWidth:'380px', textAlign:'center'}}><h2 style={{fontSize:'20px', fontWeight:'900', marginBottom:'15px'}}>ヨソるを開始</h2><button onClick={() => supabase.auth.signInWithOAuth({provider:'google'})} style={{width:'100%', padding:'12px', marginBottom:'10px', borderRadius:'8px', border:'1px solid #ddd', background:'#fff', fontWeight:'bold', display:'flex', alignItems:'center', justifyContent:'center', gap:'8px'}}><img src="https://www.google.com/favicon.ico" alt="Google icon" width="16"/>Googleでつづける</button><div style={{margin:'15px 0', color:'#999', fontSize:'12px'}}>またはメールアドレスで</div><input type="email" placeholder="メール" value={email} onChange={e => setEmail(e.target.value)} style={{width:'100%', padding:'10px', marginBottom:'8px', borderRadius:'8px', border:'1px solid #eee'}} /><input type="password" placeholder="パス" value={password} onChange={e => setPassword(e.target.value)} style={{width:'100%', padding:'10px', marginBottom:'16px', borderRadius:'8px', border:'1px solid #eee'}} /><div style={{display:'flex', gap:'8px'}}><button onClick={() => supabase.auth.signInWithPassword({email, password}).then(()=>setShowAuthModal(false))} style={{flex:1, padding:'12px', background:'#3b82f6', color:'#fff', border:'none', borderRadius:'8px'}}>ログイン</button><button onClick={() => supabase.auth.signUp({email, password}).then(()=>setShowAuthModal(false))} style={{flex:1, padding:'12px', background:'#1f2937', color:'#fff', border:'none', borderRadius:'8px'}}>新規登録</button></div><button onClick={() => supabase.auth.signInAnonymously().then(()=>setShowAuthModal(false))} style={{background:'none', border:'none', color:'#999', fontSize:'12px', marginTop:'15px'}}>ゲスト利用（匿名）</button></div></div>}

      <header>
        <div style={{textAlign:'center', margin:'6px 0 4px', position:'relative', padding:'8px 0'}}>
          <div style={{position:'absolute', top:0, left:'50%', transform:'translateX(-50%)', width:'200px', height:'100%', background:'radial-gradient(circle, rgba(139,92,246,0.1) 0%, transparent 70%)', pointerEvents:'none'}} />
          <h1 onClick={() => { setShakeTitle(true); fetchMarkets(); setTimeout(() => setShakeTitle(false), 800) }} style={{cursor:'pointer', fontSize:'32px', fontWeight:'900', background:'linear-gradient(135deg, #2563eb, #7c3aed, #ec4899, #f59e0b)', backgroundSize:'200% 200%', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent', margin:0, display:'inline-block', animation: shakeTitle ? 'bounce 0.6s ease' : 'gradientShift 4s ease infinite'}}>🔮 {config.site_title}(予測マーケット)</h1>
          <div style={{fontSize:'11px', color:'#a78bfa', fontWeight:'bold', letterSpacing:'1px', marginTop:'2px'}}>{config.site_description || '✨ 未来をヨソって(予想して)楽しもう ✨'}</div>
        </div>
        <style>{`@keyframes bounce{0%,100%{transform:translateY(0) scale(1)}25%{transform:translateY(-10px) scale(1.1) rotate(-3deg)}50%{transform:translateY(-5px) scale(1.05) rotate(2deg)}75%{transform:translateY(-2px) scale(1.02)}} @keyframes gradientShift{0%,100%{background-position:0% 50%}50%{background-position:100% 50%}}`}</style>
        {activeTab === 'home' && (
          <>{config.admin_message && <div style={{fontSize:'11px', background:'#fff', padding:'6px 8px', borderRadius:'8px', textAlign:'center', border:'1px solid #e2e8f0', color:'#64748b', marginBottom:'8px'}}>{config.admin_message}</div>}
            <div style={{display:'flex', alignItems:'center', background:'#fff', border:'1px solid #e2e8f0', borderRadius:'10px', padding:'6px 10px', margin:'6px 0', gap:'6px'}}>
              <span style={{color:'#94a3b8', fontSize:'14px'}}>🔍</span>
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="問いを検索…" style={{border:'none', outline:'none', fontSize:'13px', flex:1, background:'transparent', color:'#1f2937'}} />
              {searchQuery && <button onClick={() => setSearchQuery('')} style={{border:'none', background:'none', color:'#94a3b8', cursor:'pointer', fontSize:'14px', padding:'0'}}>✕</button>}
            </div>
            <div style={{display:'grid', gridTemplateColumns:'repeat(6, 1fr)', gap:'3px', margin:'4px 0'}}>{dbCategories.map(c => <button key={c.name} onClick={() => setActiveCategory(c.name)} style={{padding:'5px 0', fontSize:'9px', fontWeight:'bold', background:activeCategory===c.name?'#1f2937':'#fff', color:activeCategory===c.name?'#fff':'#64748b', border:'1px solid #e2e8f0', borderRadius:'6px'}}>{c.name}</button>)}</div>
            <div style={{display:'flex', justifyContent:'center', gap:'5px', overflowX:'auto', whiteSpace:'nowrap', padding:'2px 0'}}>{[
              {k:'new',l:'✨新着'},{k:'deadline',l:'⏰締切'},{k:'popular',l:'🔥人気'},{k:'results',l:'📣結果'},{k:'judging',l:'⚖️判定中'},{k:'random',l:'🎲ガチャ'}
            ].map(({k,l}) => <button key={k} onClick={() => { setSortBy(k as any); if(k==='random') fetchMarkets() }} style={{padding:'5px 10px', borderRadius:'20px', border:'none', background:sortBy===k?'#3b82f6':'#e2e8f0', color:sortBy===k?'#fff':'#64748b', fontSize:'11px', fontWeight:'bold', transition:'all 0.15s', flexShrink:0}}>{l}</button>)}</div></>
        )}
      </header>

      {activeTab === 'home' && (
        <div style={{marginTop:'15px'}}>{loadedTab !== sortBy ? <p role="status" style={{textAlign:'center', color:'#64748b', fontSize:'13px', padding:'40px 0'}}>読み込み中…</p> : markets.filter(m => (activeCategory === 'すべて' || m.category === activeCategory) && (!searchQuery || m.title.includes(searchQuery))).map(m => {
          const active = !m.is_resolved && new Date(m.end_date) > new Date()
          const msLeft = new Date(m.end_date).getTime() - new Date().getTime()
          const days = Math.ceil(msLeft / 86400000)
          const hoursLeft = Math.floor(msLeft / 3600000)
          const minsLeft = Math.floor((msLeft % 3600000) / 60000)
          const resDate = m.resolution_date ? new Date(m.resolution_date) : null
          const resDays = resDate ? Math.ceil((resDate.getTime() - new Date().getTime()) / 86400000) : null
          const voters = humanVotes[m.id] ?? {}
          const isPopular = Object.values(voters).reduce((a, b) => a + b, 0) >= 10
          const ai = aiSummaries[m.id]
          const marketJudgments = judgments[m.id] ?? []
          const isUrgent = active && days <= 2
          const isVeryUrgent = active && msLeft > 0 && msLeft < 86400000
          const catColor = categoryMeta[m.category]?.color || '#374151'
          return (
            <div key={m.id} style={{borderRadius:'20px', marginBottom:'14px', border: isUrgent ? '2px solid #ef4444' : '1px solid #e2e8f0', overflow:'hidden', background:'#fff', boxShadow:'0 2px 8px rgba(0,0,0,0.06)', opacity: 1}}>

              {/* ヘッダー: 画像あり→画像、なし→カテゴリカラーのグラデーション */}
              <div style={{position:'relative', height: m.image_url ? '140px' : '90px', background: m.image_url ? '#eee' : `linear-gradient(135deg, ${catColor}dd, ${catColor}88)`}}>
                {m.image_url && <img src={m.image_url} alt={m.title} style={{width:'100%', height:'100%', objectFit:'cover', filter: m.is_resolved ? 'grayscale(40%)' : 'none'}} />}
                <div style={{position:'absolute', inset:0, background:'linear-gradient(to top, rgba(0,0,0,0.75) 0%, transparent 55%)'}} />

                {/* バッジ行 */}
                <div style={{position:'absolute', top:10, left:10, right:10, display:'flex', justifyContent:'space-between', alignItems:'flex-start'}}>
                  <div style={{background:'rgba(0,0,0,0.45)', backdropFilter:'blur(4px)', color:'#fff', fontSize:'10px', padding:'3px 9px', borderRadius:'20px', fontWeight:'bold'}}>{m.category}</div>
                  <div style={{display:'flex', gap:'5px'}}>
                    {m.is_resolved && <div style={{background:'#10b981', color:'#fff', fontSize:'10px', padding:'3px 8px', borderRadius:'20px', fontWeight:'bold'}}>確定済み</div>}
                    {isPopular && !m.is_resolved && <div style={{background:'#f59e0b', color:'#fff', fontSize:'10px', padding:'3px 8px', borderRadius:'20px', fontWeight:'bold'}}>人気</div>}
                    {active && <div style={{background:isVeryUrgent?'#dc2626':isUrgent?'#ef4444':'rgba(0,0,0,0.65)', backdropFilter:'blur(4px)', color:'#fff', fontSize:'11px', padding:'4px 10px', borderRadius:'20px', fontWeight:'bold', letterSpacing:'0.02em', boxShadow: isUrgent ? '0 2px 6px rgba(239,68,68,0.5)' : '0 1px 4px rgba(0,0,0,0.3)'}}>
                      {msLeft <= 0 ? '⏰ 締切 本日' : isVeryUrgent ? `⏰ 締切 あと${hoursLeft}時間${minsLeft}分` : `⏰ 締切 あと${days}日`}
                    </div>}
                  </div>
                </div>

                {/* タイトル */}
                <div style={{position:'absolute', bottom:10, left:12, right:12}}>
                  <h2 style={{fontSize:'15px', margin:0, fontWeight:'800', color:'#fff', lineHeight:1.35, textShadow:'0 1px 4px rgba(0,0,0,0.5)'}}>{m.title}</h2>
                </div>
              </div>

              <div style={{padding:'10px 12px'}}>
                <JudgmentBox judgments={marketJudgments} options={m.market_options} description={m.description} />
                <ForecastPanel marketId={m.id} options={m.market_options} ai={ai} human={voters} answerIds={answersOf([...marketJudgments].reverse().find(j => j.option_id !== null) ?? { option_id: m.result_option_id, extra_option_ids: m.extra_result_option_ids })} />
                {active && ai && <div style={{fontSize:'11px', color:'#475569', lineHeight:1.6, marginBottom:'8px'}}>{PLAN_TEXT[judgePlan(m, ai.question_type)]}</div>}

                {/* 判定基準 */}
                <div style={{fontSize:'10px', color:'#94a3b8', marginBottom: m.source_url ? '6px' : '10px', lineHeight:1.5}}>
                  判定: {m.description}
                  {resDate && <span style={{marginLeft:'8px', color:'#6366f1', fontWeight:'bold'}}>📅判定日: {resDate.toLocaleDateString()}{resDays != null && resDays > 0 ? ` (${resDays}日後)` : ''}</span>}
                </div>

                {m.source_url && (
                  <div style={{marginBottom:'10px', display:'flex', alignItems:'flex-start', gap:'6px', flexWrap:'wrap'}}>
                    <a href={m.source_url} target="_blank" rel="noopener noreferrer" style={{fontSize:'10px', color:'#0284c7', textDecoration:'none', display:'inline-flex', alignItems:'center', gap:'3px', background:'#f0f9ff', padding:'3px 8px', borderRadius:'20px', border:'1px solid #bae6fd', flexShrink:0}}>
                      🔗 {(() => { try { const h = new URL(m.source_url).hostname.replace(/^www\./, ''); return h.includes('news.google.com') ? 'ニュース' : h.length > 20 ? h.slice(0, 17) + '…' : h } catch { return '参考' } })()}
                    </a>
                    {m.source_title && <span style={{fontSize:'10px', color:'#64748b', lineHeight:1.4}}>{m.source_title.length > 80 ? m.source_title.slice(0, 77) + '…' : m.source_title}</span>}
                  </div>
                )}

                {/* アクションエリア */}
                {active ? (
                  selectedMarketId === m.id ? (
                    <div style={{background:'#f8fafc', padding:'12px', borderRadius:'14px', border:'1px solid #e2e8f0'}}>
                      <div style={{display:'flex', gap:'6px', flexWrap:'wrap', marginBottom:'10px'}}>
                        {m.market_options.map((o: any) => (
                          <button key={o.id} onClick={()=>setSelectedOptionId(o.id)} style={{padding:'8px 14px', borderRadius:'20px', border:selectedOptionId===o.id?`2px solid ${catColor}`:'1px solid #cbd5e1', fontSize:'12px', background: selectedOptionId===o.id ? catColor : '#fff', color:selectedOptionId===o.id?'#fff':'#475569', fontWeight: selectedOptionId===o.id ? 'bold' : 'normal', transition:'all 0.15s'}}>{o.name}</button>
                        ))}
                      </div>
                      <div style={{display:'flex', alignItems:'center', gap:'10px', marginBottom:'10px'}}>
                        <input type="range" min="10" max={profile?.point_balance || 1000} step="10" value={voteAmount} onChange={e => setVoteAmount(Number(e.target.value))} style={{flex:1, accentColor:catColor}} />
                        <input type="number" value={voteAmount} onChange={e => setVoteAmount(Number(e.target.value))} style={{width:'70px', border:'1px solid #cbd5e1', borderRadius:'8px', padding:'5px', fontSize:'13px', textAlign:'center'}} />
                        <span style={{fontSize:'12px', color:'#64748b'}}>pt</span>
                      </div>
                      <button onClick={handleVote} style={{width:'100%', padding:'14px', background:'linear-gradient(135deg, #1f2937, #374151)', color:'#fff', borderRadius:'12px', fontWeight:'bold', border:'none', fontSize:'15px', boxShadow:'0 4px 12px rgba(0,0,0,0.3)', letterSpacing:'1px'}}>🎯 ヨソりを確定！</button>
                    </div>
                  ) : (
                    <button onClick={()=>setSelectedMarketId(m.id)} className="yosoru-btn" style={{width:'100%', padding:'12px', background:`linear-gradient(135deg, ${catColor}, ${catColor}cc)`, color:'#fff', borderRadius:'12px', fontWeight:'bold', border:'none', fontSize:'15px', boxShadow:`0 4px 14px ${catColor}55`, position:'relative', overflow:'hidden'}}>🔮 ヨソる</button>
                  )
                ) : (
                  marketJudgments.length === 0 && <div style={{textAlign:'center', fontSize:'12px', color: m.is_resolved ? '#047857' : '#475569', padding:'8px', background: m.is_resolved ? '#ecfdf5' : '#f1f5f9', borderRadius:'8px', fontWeight: m.is_resolved ? 'bold' : 'normal'}}>
                    {m.is_resolved ? `正解: ${m.market_options.filter((o:any) => o.id === m.result_option_id || m.extra_result_option_ids?.includes(o.id)).map((o:any) => o.name).join('／') || '未設定'}` : '⚖️ 判定中'}
                  </div>
                )}
                {/* シェアボタン */}
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`「${m.title}」\nあなたはどう予測する？\n\n#ヨソる #予測市場`)}`}
                  target="_blank" rel="noopener noreferrer"
                  style={{display:'flex', alignItems:'center', justifyContent:'center', gap:'5px', marginTop:'8px', padding:'8px', background:'#000', color:'#fff', borderRadius:'10px', fontSize:'12px', fontWeight:'bold', textDecoration:'none'}}
                >
                  𝕏 この問いをシェア
                </a>
              </div>
            </div>
          )
        })}</div>
      )}

      {activeTab === 'ranking' && (
        <div>
          <h2 style={{textAlign:'center', fontSize:'20px', fontWeight:'900', margin:'10px 0 15px', background:'linear-gradient(135deg, #d97706, #f59e0b)', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent'}}>🏆 予想師ランキング</h2>
          <div style={{ border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', background:'#fff' }}>
          {ranking.map((u, i) => (
            <div key={u.id} style={{ display: 'flex', alignItems: 'center', padding: i < 3 ? '18px 16px' : '12px 16px', borderBottom: '1px solid #f1f5f9', background: i === 0 ? 'linear-gradient(135deg, #fffbeb, #fef3c7)' : i === 1 ? '#fefce8' : i === 2 ? '#fffbf0' : u.id === profile?.id ? '#eff6ff' : '#fff' }}>
              <div style={{ width: '45px', fontSize: i < 3 ? '28px' : '16px', textAlign: 'center', fontWeight:'bold', color: i >= 3 ? '#94a3b8' : undefined }}>{i === 0 ? '👑' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`}</div>
              <div style={{ flex: 1, marginLeft: '10px' }}>
                <strong style={{fontSize: i < 3 ? '15px' : '13px'}}>{u.username || '名無しさん'}</strong>
                {u.id === profile?.id && <span style={{fontSize:'10px', marginLeft:'5px', color:'#3b82f6', fontWeight:'bold'}}>(あなた)</span>}
              </div>
              <div style={{ fontWeight: '900', fontSize: i < 3 ? '16px' : '14px', color: i === 0 ? '#d97706' : i === 1 ? '#6b7280' : i === 2 ? '#92400e' : '#475569' }}>{u.point_balance.toLocaleString()} <span style={{fontSize:'11px', fontWeight:'normal'}}>pt</span></div>
            </div>
          ))}
          </div>
          <AiRanking />
        </div>
      )}

      {activeTab === 'mypage' && (
        <div>
          {!session ? <div style={{textAlign:'center', padding:'40px'}}><button onClick={()=>setShowAuthModal(true)} style={{padding:'12px 24px', background:'#3b82f6', color:'#fff', border:'none', borderRadius:'8px', fontWeight:'bold'}}>ログインして開始</button></div> : 
          <>
            <div style={{background:'linear-gradient(135deg, #1e3a8a, #3b82f6)', color:'#fff', padding:'30px 20px', borderRadius:'24px', textAlign:'center', boxShadow:'0 10px 20px rgba(30,58,138,0.2)', marginBottom:'25px'}}>
              {isEditingName ? (
                <div style={{display:'flex', gap:'8px', justifyContent:'center', alignItems:'center'}}>
                  <input value={newUsername} onChange={e=>setNewUsername(e.target.value)} style={{color:'#333', borderRadius:'8px', padding:'8px 12px', border:'none', width:'150px'}} />
                  <button onClick={handleUpdateName} style={{background:'#10b981', color:'#fff', border:'none', padding:'8px 15px', borderRadius:'8px', fontWeight:'bold'}}>保存</button>
                </div>
              ) : (
                <div>
                  <span style={{fontSize:'20px', fontWeight:'900'}}>{profile?.username || '名無しさん'}</span>
                  <button onClick={()=>setIsEditingName(true)} style={{fontSize:'11px', marginLeft:'10px', background:'rgba(255,255,255,0.2)', color:'#fff', border:'none', padding:'4px 10px', borderRadius:'6px'}}>名前変更</button>
                </div>
              )}
              <div style={{fontSize:'36px', fontWeight:'900', marginTop:'15px'}}>{profile?.point_balance?.toLocaleString()} <span style={{fontSize:'16px', opacity:0.8}}>pt</span></div>
              <div style={{fontSize:'11px', opacity:0.7, marginTop:'5px'}}>保有スコア</div>
              {session?.user?.email && <div style={{fontSize:'10px', opacity:0.6, marginTop:'8px'}}>📧 {session.user.email}</div>}
            </div>

            <h3 style={{fontSize:'16px', fontWeight:'800', margin:'0 0 15px'}}>📜 ヨソり履歴</h3>
            {myBets.map(b => {
              const answers = answersOf({ option_id: b.markets.result_option_id, extra_option_ids: b.markets.extra_result_option_ids });
              const isWin = b.markets.is_resolved && answers.includes(b.market_option_id);
              const isRefunded = b.markets.is_resolved && b.markets.result_option_id === null;
              const pool = b.markets.total_pool || 0;
              const winPool = (b.markets.market_options ?? []).filter((o:any) => answers.includes(o.id)).reduce((sum:number, o:any) => sum + (o.pool || 0), 0);
              const ratio = winPool > 0 ? pool / winPool : 0;
              const odds = ratio.toFixed(1);
              const payout = isWin ? Math.round(b.amount * ratio) : 0;

              return (
                <div key={b.id} style={{padding:'15px', background:'#fff', border:'1px solid #e2e8f0', borderRadius:'16px', marginBottom:'10px', borderLeft: isRefunded ? '6px solid #94a3b8' : isWin ? '6px solid #10b981' : b.markets.is_resolved ? '6px solid #ef4444' : '6px solid #cbd5e1'}}>
                  <div style={{fontSize:'11px', color:'#64748b'}}>{b.markets.title}</div>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-end', marginTop:'5px'}}>
                    <div>
                      <div style={{fontSize:'13px', fontWeight:'bold'}}>{b.market_options.name} / {b.amount}pt</div>
                      {isWin && (
                        <div style={{fontSize:'11px', color:'#10b981', fontWeight:'bold'}}>獲得: +{payout.toLocaleString()}pt ({odds}倍)</div>
                      )}
                    </div>
                    <div style={{textAlign:'right'}}>
                      <div style={{fontSize: isWin ? '14px' : '12px', fontWeight:'bold', color: b.markets.is_resolved && !isRefunded ? (isWin ? '#10b981' : '#ef4444') : '#666'}}>
                        {isRefunded ? '↩️ ポイント返却' : b.markets.is_resolved ? (isWin ? '🎉🎯 的中！' : '😢 不的中') : '⏳ 判定中'}
                      </div>
                      {isWin && (
                        <button 
                          onClick={() => {
                            const text = `【的中！】「${b.markets.title}」の予想を当てました！🎯\n🔥 ${odds}倍の配当で ${payout}pt 獲得！\n#ヨソる #予測市場`;
                            window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(window.location.origin)}`, '_blank');
                          }}
                          style={{fontSize:'10px', background:'#000', color:'#fff', border:'none', padding:'4px 8px', borderRadius:'6px', marginTop:'5px', cursor:'pointer', fontWeight:'bold'}}
                        >
                          𝕏 的中報告
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
            <button onClick={()=>supabase.auth.signOut()} style={{width:'100%', marginTop:'20px', color:'#ef4444', background:'#fff', border:'1px solid #ef4444', padding:'12px', borderRadius:'12px', fontWeight:'bold'}}>ログアウト</button>
          </>}
        </div>
      )}

      {activeTab === 'info' && (
        <div style={{ fontSize: '13px', padding: '10px' }}>
          <section style={{background:'#fff', padding:'20px', borderRadius:'16px', border:'1px solid #e2e8f0', marginBottom:'20px'}}>
            <h3 style={{borderBottom:'3px solid #3b82f6', paddingBottom:'8px', marginTop:0, fontWeight:'900'}}>📖 ヨソるの遊び方</h3>
            <p>1. 未来に起こる出来事を予想し、自分の信じる答えにポイントをヨソ（ベット）ります。</p>
            <p>2. 予想が的中すると、外れた人のポイントを含めたプールから、オッズに応じて配当ポイントを獲得できます。</p>
            <p>3. 「🤖 AI100人」は、性格の違うAIたちによる予想です。実際の人の票とは分けて表示し、ポイントの配当にも含めません。</p>
            <p>4. 結果は、公式発表や報道で確かめて「✅ 確定結果」として発表します。結果が出るのが先の問いは、締切時に「🤖 AI判定」で精算し、後日「📣 答え合わせ」をします。正解のない問いや、結果を確かめられない問いは、使ったポイントを返却します。</p>
            <p>5. ポイントは無料のゲーム内通貨であり、現実の金銭で購入したり換金したりすることはできません。</p>
          </section>

          <section style={{background:'#fff', padding:'20px', borderRadius:'16px', border:'1px solid #e2e8f0'}}>
            <h3 style={{borderBottom:'3px solid #3b82f6', paddingBottom:'8px', marginTop:0, fontWeight:'900'}}>⚖️ 利用規約・法的ガイドライン</h3>
            <div style={{lineHeight:'1.6', color:'#475569'}}>
              <p><strong>1. 賭博罪の不該当性について</strong><br/>本サービスは刑法185条（賭博罪）に抵触しない娯楽用シミュレーターです。ポイントの現金交換、財物への引換機能は一切提供しません。</p>
              <p><strong>2. 景品表示法の遵守</strong><br/>ランキング報酬やキャンペーンで提供されるデジタル資産（NFT等）は、景品表示法に基づき、法令の定める範囲内で提供されます。</p>
              <p><strong>3. アカウントの管理</strong><br/>複数アカウントによるポイントの不正取得、自動操作、またはポイントのリアルマネー取引（RMT）を固く禁じます。違反時は全スコアを没収します。</p>
              <p><strong>4. デジタル特典について</strong><br/>付与されるデジタル資産や称号はサービス内での娯楽を目的としたものであり、投資対象や経済的価値を有するものではありません。</p>
            </div>
          </section>
          <div style={{ textAlign: 'center', marginTop: '40px' }}><Link href="/admin" style={{ color: '#eee', textDecoration: 'none', fontSize: '10px' }}>admin</Link></div>
        </div>
      )}

      {activeTab === 'submit' && (
        <div style={{ padding: '4px 0 20px' }}>
          <h2 style={{ fontSize: '18px', fontWeight: '900', margin: '0 0 4px' }}>✏️ 問いを投稿する</h2>
          <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 18px' }}>あなたが気になる未来を問いにしよう。審査後に掲載されます。</p>
          {!session ? (
            <div style={{ textAlign: 'center', padding: '40px 20px', background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
              <p style={{ color: '#64748b', marginBottom: '16px', fontSize: '14px' }}>投稿するにはログインが必要です</p>
              <button onClick={() => setShowAuthModal(true)} style={{ padding: '12px 28px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 'bold', fontSize: '14px' }}>ログインして投稿</button>
            </div>
          ) : submitDone ? (
            <div style={{ textAlign: 'center', padding: '40px 20px', background: '#fff', borderRadius: '16px', border: '2px solid #10b981' }}>
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎉</div>
              <h3 style={{ fontWeight: '900', margin: '0 0 8px', fontSize: '20px' }}>投稿しました！</h3>
              <p style={{ color: '#64748b', marginBottom: '20px', fontSize: '13px' }}>審査後に掲載されます。ありがとうございます！</p>
              <button onClick={() => setSubmitDone(false)} style={{ padding: '10px 24px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold' }}>もう一つ投稿する</button>
            </div>
          ) : (
            <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#374151', display: 'block', marginBottom: '5px' }}>問いのタイトル <span style={{ color: '#ef4444' }}>*</span></label>
                <textarea value={submitForm.title} onChange={e => setSubmitForm(f => ({ ...f, title: e.target.value }))} placeholder="例：大谷翔平は今シーズン60本塁打を超えるか？" rows={2} style={{ width: '100%', padding: '10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '14px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'sans-serif' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#374151', display: 'block', marginBottom: '5px' }}>カテゴリ</label>
                  <select value={submitForm.category} onChange={e => setSubmitForm(f => ({ ...f, category: e.target.value }))} style={{ width: '100%', padding: '10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                    {dbCategories.filter(c => c.name !== 'すべて').map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#374151', display: 'block', marginBottom: '5px' }}>締め切り</label>
                  <select value={submitForm.endDays} onChange={e => setSubmitForm(f => ({ ...f, endDays: Number(e.target.value) }))} style={{ width: '100%', padding: '10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                    {[
                      { days: 3, label: '3日後' }, { days: 7, label: '1週間後' }, { days: 14, label: '2週間後' },
                      { days: 30, label: '1ヶ月後' }, { days: 90, label: '3ヶ月後' }, { days: 180, label: '6ヶ月後' },
                      { days: 270, label: '9ヶ月後' }, { days: 365, label: '1年後' },
                    ].map(({ days, label }) => <option key={days} value={days}>{label}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#374151', display: 'block', marginBottom: '5px' }}>選択肢 <span style={{ color: '#ef4444' }}>*</span> <span style={{ color: '#94a3b8', fontWeight: 'normal' }}>（カンマ区切りで入力・2つ以上）</span></label>
                <input
                  value={submitForm.optionsText}
                  onChange={e => setSubmitForm(f => ({ ...f, optionsText: e.target.value }))}
                  placeholder="例：超える, 超えない, わからない"
                  style={{ width: '100%', padding: '9px 10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', boxSizing: 'border-box' }}
                />
                {submitForm.optionsText.trim() && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '6px' }}>
                    {submitForm.optionsText.split(',').map(s => s.trim()).filter(s => s).map((opt, i) => (
                      <span key={i} style={{ fontSize: '11px', background: '#eff6ff', color: '#1d4ed8', borderRadius: '20px', padding: '2px 10px' }}>{opt}</span>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#374151', display: 'block', marginBottom: '5px' }}>補足・コメント <span style={{ color: '#94a3b8', fontWeight: 'normal' }}>（任意）</span></label>
                <textarea value={submitForm.description} onChange={e => setSubmitForm(f => ({ ...f, description: e.target.value }))} placeholder="判定基準や理由など" rows={2} style={{ width: '100%', padding: '10px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'sans-serif' }} />
              </div>
              <button onClick={handleSubmitQuestion} disabled={submitLoading} style={{ width: '100%', padding: '14px', background: submitLoading ? '#94a3b8' : '#3b82f6', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '15px', cursor: submitLoading ? 'default' : 'pointer' }}>
                {submitLoading ? '送信中…' : '✏️ 問いを投稿する'}
              </button>
            </div>
          )}
        </div>
      )}

      <nav style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: '#fff', display: 'flex', justifyContent: 'space-around', padding: '10px 0', borderTop: '1px solid #e2e8f0', zIndex: 100 }}>
        <button onClick={() => setActiveTab('home')} style={{ background: 'none', border: 'none', color: activeTab === 'home' ? '#3b82f6' : '#94a3b8', fontSize:'11px', fontWeight:'bold' }}>🏠<br />ホーム</button>
        <button onClick={() => setActiveTab('ranking')} style={{ background: 'none', border: 'none', color: activeTab === 'ranking' ? '#3b82f6' : '#94a3b8', fontSize:'11px', fontWeight:'bold' }}>👑<br />ランク</button>
        <button onClick={() => setActiveTab('submit')} style={{ background: 'none', border: 'none', color: activeTab === 'submit' ? '#3b82f6' : '#94a3b8', fontSize:'11px', fontWeight:'bold' }}>✏️<br />投稿</button>
        <button onClick={() => setActiveTab('mypage')} style={{ background: 'none', border: 'none', color: activeTab === 'mypage' ? '#3b82f6' : '#94a3b8', fontSize:'11px', fontWeight:'bold' }}>👤<br />マイペ</button>
        <button onClick={() => setActiveTab('info')} style={{ background: 'none', border: 'none', color: activeTab === 'info' ? '#3b82f6' : '#94a3b8', fontSize:'11px', fontWeight:'bold' }}>📖<br />ガイド</button>
      </nav>
    </div>
  )
}
