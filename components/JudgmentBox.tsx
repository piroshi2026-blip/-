import type { PublicJudgment } from '../lib/publicForecast'
import { answersOf, isMajorityRule, type JudgmentKind } from '../lib/judge/rules'

type Option = { id: number; name: string }

const LOOK: Record<JudgmentKind, { label: string; note: string; color: string; bg: string; border: string }> = {
  confirmed: { label: '✅ 確定結果', note: '実際に起きた結果です', color: '#047857', bg: '#ecfdf5', border: '#6ee7b7' },
  ai_verdict: { label: '🤖 AI判定', note: '本当の結果はまだ出ていません。出たら答え合わせをします', color: '#6d28d9', bg: '#f5f3ff', border: '#c4b5fd' },
  opinion: { label: '🗳️ みんなの意見', note: '正解のない問いです。使ったポイントは返却しました', color: '#1d4ed8', bg: '#eff6ff', border: '#93c5fd' },
  undeterminable: { label: '⚪ 判定不能', note: '確かな結果を確認できず、使ったポイントは返却しました', color: '#475569', bg: '#f1f5f9', border: '#cbd5e1' },
}

/** 判定とその理由。judgments は古い順（答え合わせがあれば最後） */
export function JudgmentBox({ judgments, options, description }: { judgments: PublicJudgment[]; options: Option[]; description?: string | null }) {
  const byMajority = isMajorityRule(description)
  const nameOf = (id: number | null) => options.find(o => o.id === id)?.name ?? ''
  const verdict = judgments.find(j => j.kind === 'ai_verdict')
  const answered = judgments.some(j => j.is_followup)
  return (
    <>
      {judgments.map(j => {
        const majority = byMajority && j.kind === 'confirmed'
        const look = majority ? { ...LOOK.confirmed, label: '🗳️ 最多票で決定', note: '予告どおり、最も多く選ばれた答えを正解としました' } : LOOK[j.kind]
        const label = j.is_followup ? '📣 答え合わせ（確定結果）' : look.label
        return (
          <div key={j.id} style={{ background: look.bg, border: `1px solid ${look.border}`, borderRadius: '12px', padding: '12px', marginBottom: '10px' }}>
            <div style={{ fontSize: '12px', fontWeight: 'bold', color: look.color }}>{label}</div>
            {j.option_id !== null && <div style={{ fontSize: '17px', fontWeight: 900, margin: '4px 0' }}>{answersOf(j).map(nameOf).join('／')}</div>}
            {answersOf(j).length > 1 && <div style={{ fontSize: '11px', color: '#475569' }}>正解が複数ある問いです。どれを選んだ人も的中です</div>}
            {j.is_followup && verdict && (
              <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '4px' }}>
                {answersOf(verdict).some(id => answersOf(j).includes(id)) ? '🎯 AI判定は当たっていました' : '❌ AI判定は外れていました'}
              </div>
            )}
            <p style={{ fontSize: '13px', lineHeight: 1.7, margin: '6px 0' }}>{j.summary}</p>
            {j.details.map(d => (
              <div key={d.option_id} style={{ fontSize: '12px', lineHeight: 1.6, marginTop: '4px' }}><strong>{nameOf(d.option_id)}</strong>：{d.text}</div>
            ))}
            {j.evidence.length > 0 && (
              <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontSize: '11px', lineHeight: 1.6 }}>
                {j.evidence.map(e => (
                  <li key={e.url}>{e.point}（<a href={e.url} target="_blank" rel="noopener noreferrer" style={{ color: '#0369a1', overflowWrap: 'anywhere' }}>{e.title || e.url}</a>）</li>
                ))}
              </ul>
            )}
            <div style={{ fontSize: '10px', color: '#64748b', marginTop: '8px' }}>{j.kind === 'ai_verdict' && answered ? '締切の時点でのAIの見立てです' : look.note}{j.kind !== 'undeterminable' && !majority && '。理由はAIがまとめています'}。</div>
          </div>
        )
      })}
    </>
  )
}
