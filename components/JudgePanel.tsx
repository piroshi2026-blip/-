import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { answersOf, type JudgmentKind } from '../lib/judge/rules'
import type { PublicJudgment } from '../lib/publicForecast'

type Proposal = PublicJudgment & {
  markets: {
    title: string
    description: string | null
    end_date: string
    total_pool: number | null
    market_options: { id: number; name: string; pool: number | null }[]
    ai_market_summary: { counts: Record<string, number>; total: number } | null
  }
}

const KIND_LABEL: Record<JudgmentKind, string> = {
  confirmed: '✅ 確定結果（配当する）',
  ai_verdict: '🤖 AI判定（配当する・後日答え合わせ）',
  opinion: '🗳️ 正解なし（ポイント返却）',
  undeterminable: '⚪ 判定不能（ポイント返却）',
}

const button = (bg: string): CSSProperties => ({ padding: '9px 14px', background: bg, color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' })
const field: CSSProperties = { width: '100%', padding: '8px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '13px', boxSizing: 'border-box', background: '#fff' }

async function call(action: string, params: Record<string, unknown> = {}) {
  const res = await fetch('/api/admin/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...params }),
  })
  // 時間切れのときは JSON 以外が返る
  const data = await res.json().catch(() => ({ error: `サーバーが応答しませんでした（${res.status}）` }))
  if (!res.ok) throw new Error(data.error || '不明なエラー')
  return data
}

function ProposalCard({ proposal: p, busy, onAction, onOpenMarket }: {
  proposal: Proposal
  busy: boolean
  onAction: (action: string, params: Record<string, unknown>) => void
  onOpenMarket: (marketId: number) => void
}) {
  // 問い管理から始めた空の案は、いちばん多い「確定結果」を選んだ状態で見せる
  const isBlank = p.kind === 'undeterminable' && p.confidence === null && !p.summary
  const [kind, setKind] = useState<JudgmentKind>(isBlank ? 'confirmed' : p.kind)
  const [optionIds, setOptionIds] = useState<number[]>(answersOf(p))
  const [summary, setSummary] = useState(p.summary)
  const hasAnswer = kind === 'confirmed' || kind === 'ai_verdict'
  const picked = p.markets.market_options.filter(o => optionIds.includes(o.id))
  const answer = picked.map(o => o.name).join('／')
  const winningPool = picked.reduce((sum, o) => sum + (o.pool ?? 0), 0)
  const toggle = (id: number) => setOptionIds(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]))

  const approve = () => {
    const effect = p.is_followup ? '（答え合わせとして公開。ポイントは動きません）' : hasAnswer ? `正解「${answer}」で配当します。` : 'ポイントを全員に返却します。'
    if (confirm(`「${p.markets.title}」\n${effect}\nあとから取り消せません。公開しますか？`)) onAction('approve', { id: p.id, kind, optionIds: picked.map(o => o.id), summary })
  }

  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', marginBottom: '12px' }}>
      <div style={{ fontWeight: 'bold', fontSize: '14px', lineHeight: 1.5 }}>{p.is_followup && '📣 答え合わせ：'}{p.markets.title}</div>
      <div style={{ fontSize: '11px', color: '#64748b', margin: '4px 0 10px', lineHeight: 1.6 }}>
        締切 {new Date(p.markets.end_date).toLocaleDateString('ja-JP')}{p.confidence !== null && ` ・ AIの自信 ${p.confidence}%`}<br />{p.markets.description}
      </div>
      <div style={{ display: 'grid', gap: '8px' }}>
        <label style={{ fontSize: '12px' }}>判定の種類
          <select value={kind} disabled={p.is_followup} onChange={e => setKind(e.target.value as JudgmentKind)} style={field}>
            {Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        {hasAnswer && (
          <fieldset style={{ fontSize: '12px', border: '1px solid #cbd5e1', borderRadius: '8px', margin: 0, padding: '6px 10px' }}>
            <legend>正解（複数選べます）</legend>
            {p.markets.market_options.map(o => (
              <label key={o.id} style={{ display: 'flex', gap: '8px', padding: '5px 0', lineHeight: 1.5, fontSize: '13px' }}>
                <input type="checkbox" checked={optionIds.includes(o.id)} onChange={() => toggle(o.id)} />
                <span>{o.name}<span style={{ color: '#64748b' }}>（{o.pool ?? 0}pt{p.markets.ai_market_summary ? `・AI ${p.markets.ai_market_summary.counts[o.id] ?? 0}人` : ''}）</span></span>
              </label>
            ))}
            {!p.is_followup && winningPool > 0 && (
              <div style={{ color: '#047857', fontWeight: 'bold' }}>当てた人の配当：賭けたポイントの約{((p.markets.total_pool ?? 0) / winningPool).toFixed(2)}倍</div>
            )}
          </fieldset>
        )}
        <label style={{ fontSize: '12px' }}>サイトに出す理由
          <textarea value={summary} onChange={e => setSummary(e.target.value)} rows={5} style={{ ...field, lineHeight: 1.6, fontFamily: 'inherit' }} />
        </label>
      </div>
      {p.evidence.length > 0 && (
        <ul style={{ fontSize: '12px', lineHeight: 1.7, paddingLeft: '18px', margin: '8px 0' }}>
          {p.evidence.map(e => <li key={e.url}>{e.point}（<a href={e.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere' }}>{e.title || e.url}</a>）</li>)}
        </ul>
      )}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
        <button disabled={busy || (hasAnswer && picked.length === 0)} onClick={approve} style={button('#047857')}>この内容で公開</button>
        <button disabled={busy} onClick={() => onAction('retry', { id: p.id })} style={button('#64748b')}>もう一度調べる</button>
        <button onClick={() => onOpenMarket(p.market_id)} style={button('#0369a1')}>問い管理で見る</button>
      </div>
    </div>
  )
}

/** 判定案の確認と、AIの処理の手動実行 */
export function JudgePanel({ focusMarketId, onShowAll, onPublished, onOpenMarket }: {
  /** 問い管理から開いた問い。指定があればその案だけを出す */
  focusMarketId: number | null
  onShowAll: () => void
  onPublished: () => void
  onOpenMarket: (marketId: number) => void
}) {
  const [proposals, setProposals] = useState<Proposal[] | null>(null)
  const [mode, setMode] = useState<'auto' | 'manual'>('manual')
  const [cost, setCost] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const data = await call('list')
    setProposals(data.proposals)
    setMode(data.mode)
    setCost(`今月のAI費用（投票と判定）: ${data.spentUsd.toFixed(2)}ドル / 上限 ${data.limitUsd}ドル`)
  }, [])
  useEffect(() => {
    load().catch(e => setMessage(`エラー: ${e.message}（supabase/sql/ai100_judge.sql を実行済みか確認してください）`))
  }, [load])

  const run = async (action: string, params: Record<string, unknown>, describe: (data: any) => string) => {
    setBusy(true)
    setMessage('処理中… 数分かかることがあります')
    try {
      const data = await call(action, params)
      await load()
      setMessage([describe(data), ...(data.errors ?? []).map((e: string) => `⚠️ ${e}`)].join('\n'))
      if (action === 'approve' || action === 'closeEmpty') onPublished()
    } catch (e) {
      setMessage(`エラー: ${e instanceof Error ? e.message : String(e)}`)
    }
    setBusy(false)
  }

  const shown = proposals?.filter(p => focusMarketId === null || p.market_id === focusMarketId)

  return (
    <section style={{ background: '#f8fafc', padding: '20px', borderRadius: '16px' }}>
      <h3 style={{ marginTop: 0 }}>⚖️ 結果の判定</h3>
      <p style={{ fontSize: '12px', color: '#475569', lineHeight: 1.7 }}>
        {mode === 'auto'
          ? '現在は「自動公開」です。AIの判定がそのままサイトに出ます。'
          : '現在は「承認制」です。AIが調べた判定案を確認し、「この内容で公開」を押すとサイトに出てポイントが動きます。'}
      </p>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <button disabled={busy} style={button('#6d28d9')} onClick={() => run('run', {}, d => `${d.judged.map((j: any) => `・${j.title} → ${j.result}`).join('\n') || '判定する問いはありません'}\n残り ${d.remaining}件`)}>
          AIに3問調べさせる
        </button>
        <button disabled={busy} style={button('#2563eb')} onClick={() => run('vote', {}, d => `AI有識者が投票: ${d.voted.length}問`)}>AI有識者に3問投票させる</button>
        <button disabled={busy} style={button('#64748b')} onClick={() => {
          if (confirm('締切を過ぎ、誰も投票していない問いをすべて「結果なし」で閉じます。ポイントは動きません。よろしいですか？')) run('closeEmpty', {}, d => `${d.closed}問を閉じました`)
        }}>投票のない過去の問いを閉じる</button>
      </div>
      {cost && <p style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>💴 {cost}</p>}
      {message && <pre role="status" style={{ whiteSpace: 'pre-wrap', background: '#e2e8f0', borderRadius: '8px', padding: '10px', fontSize: '12px', fontFamily: 'inherit', lineHeight: 1.7 }}>{message}</pre>}
      {proposals && <div style={{ fontSize: '13px', fontWeight: 'bold', margin: '12px 0' }}>承認待ち {proposals.length}件</div>}
      {focusMarketId !== null && <button style={{ ...button('#475569'), marginBottom: '12px' }} onClick={onShowAll}>選んだ問いだけを表示中 ― すべて表示</button>}
      {shown?.map(p => (
        <ProposalCard onOpenMarket={onOpenMarket} key={p.id} proposal={p} busy={busy}
          onAction={(action, params) => run(action, params, () => (action === 'approve' ? '公開しました' : '案を取り下げました。次の処理で調べ直します'))} />
      ))}
    </section>
  )
}
