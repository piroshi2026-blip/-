import { useState } from 'react'
import { expertOf } from '../lib/experts/experts'
import { loadAiVoices, type AiSummary, type AiVoice } from '../lib/publicForecast'

type Option = { id: number; name: string }
const AI_COLOR = '#7c3aed'
const HUMAN_COLOR = '#2563eb'
/** これより人の票が少ないうちは、AIとの食い違いを取り上げない */
const MIN_VOTERS_TO_COMPARE = 3

const top = (counts: Record<string, number>) => {
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1])
  return sorted.length > 1 && sorted[0][1] === sorted[1][1] ? null : sorted[0]?.[0] ?? null
}

function Bar({ value, total, color, unit }: { value: number; total: number; color: string; unit: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <div style={{ flex: 1, height: '8px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
        <div style={{ width: `${total ? (value / total) * 100 : 0}%`, height: '100%', background: color, borderRadius: '4px', transition: 'width 0.3s' }} />
      </div>
      <span style={{ width: '44px', textAlign: 'right', fontSize: '12px', fontWeight: 700, color }}>{value}{unit}</span>
    </div>
  )
}

/** AI有識者の予想と人の票を、合算せずに並べて見せる */
export function ForecastPanel({ marketId, options, ai, human, answerIds }: {
  marketId: number
  options: Option[]
  ai?: AiSummary
  human: Record<string, number>
  answerIds: number[]
}) {
  const [voices, setVoices] = useState<AiVoice[] | null>(null)
  const [open, setOpen] = useState(false)
  /** 最初は専門が近い人だけを出す */
  const [showOthers, setShowOthers] = useState(false)
  const voters = Object.values(human).reduce((a, b) => a + b, 0)
  const humanTop = top(human)
  const split = ai && humanTop && voters >= MIN_VOTERS_TO_COMPARE && top(ai.counts) !== null && top(ai.counts) !== humanTop
  const nameOf = (id: number) => options.find(o => o.id === id)?.name ?? ''

  const specialists = (voices ?? []).filter(v => v.is_main)
  const others = (voices ?? []).filter(v => !v.is_main)

  const toggle = async () => {
    setOpen(!open)
    if (!voices) setVoices(await loadAiVoices(marketId))
  }

  return (
    <div style={{ marginBottom: '10px' }}>
      <div style={{ display: 'flex', gap: '12px', fontSize: '11px', fontWeight: 'bold', marginBottom: '8px' }}>
        {ai && <span style={{ color: AI_COLOR }}>🤖 AI有識者 {ai.total}人</span>}
        <span style={{ color: HUMAN_COLOR }}>👤 みんな {voters > 0 ? `${voters}票` : '（まだ0票。最初の1人になろう）'}</span>
      </div>
      {split && (
        <div style={{ background: '#fef3c7', color: '#92400e', borderRadius: '8px', padding: '6px 10px', fontSize: '12px', fontWeight: 'bold', marginBottom: '8px' }}>
          ⚡ AIと人間で予想が割れています！
        </div>
      )}
      {options.map(o => (
        <div key={o.id} style={{ marginBottom: '8px' }}>
          <div style={{ fontSize: '12px', lineHeight: 1.4, marginBottom: '2px', color: answerIds.includes(o.id) ? '#047857' : '#1e293b', fontWeight: answerIds.includes(o.id) ? 'bold' : 'normal' }}>
            {answerIds.includes(o.id) ? '👑 ' : ''}{o.name}
          </div>
          {ai && <Bar value={ai.counts[o.id] ?? 0} total={ai.total} color={AI_COLOR} unit="人" />}
          {voters > 0 && <Bar value={human[o.id] ?? 0} total={voters} color={HUMAN_COLOR} unit="票" />}
        </div>
      ))}
      {ai && (
        <>
          <button onClick={toggle} aria-expanded={open} style={{ width: '100%', padding: '8px', background: '#f5f3ff', color: AI_COLOR, border: '1px solid #ddd6fe', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold' }}>
            {open ? '閉じる' : '💬 有識者たちの読みを見る'}
          </button>
          {open && (
            <div style={{ marginTop: '8px' }}>
              {voices === null && <div style={{ fontSize: '12px', color: '#64748b' }}>読み込み中…</div>}
              {[...specialists, ...(showOthers ? others : [])].map(v => <Voice key={v.persona_key} voice={v} answer={nameOf(v.option_id)} />)}
              {!showOthers && others.length > 0 && (
                <button onClick={() => setShowOthers(true)} style={{ width: '100%', padding: '10px', background: 'none', border: 'none', color: AI_COLOR, fontSize: '12px', fontWeight: 'bold' }}>
                  ほかの分野の{others.length}人の見方も見る
                </button>
              )}
            </div>
          )}
          <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px' }}>有識者は全員、AIが演じる架空の人物です。実在の専門家の意見ではありません。</div>
        </>
      )}
    </div>
  )
}

function Voice({ voice, answer }: { voice: AiVoice; answer: string }) {
  const e = expertOf(voice.persona_key)
  if (!e) return null
  return (
    <div style={{ display: 'flex', gap: '10px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
      <div aria-hidden style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#f5f3ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>{e.icon}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e293b' }}>{e.name} <span style={{ fontSize: '10px', fontWeight: 'normal', color: '#64748b' }}>AI・{e.field}{voice.is_main ? '（専門）' : ''}</span></div>
        <div style={{ fontSize: '11px', fontWeight: 'bold', color: AI_COLOR }}>→ {answer}</div>
        <div style={{ fontSize: '12px', lineHeight: 1.5 }}>{voice.reason}</div>
      </div>
    </div>
  )
}
