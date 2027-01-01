import { useState } from 'react'
import { MAIN_PERSONAS, personaLabel } from '../lib/ai100/personas'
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

/** AI100人の予想と人の票を、合算せずに並べて見せる */
export function ForecastPanel({ marketId, options, ai, human, answerIds }: {
  marketId: number
  options: Option[]
  ai?: AiSummary
  human: Record<string, number>
  answerIds: number[]
}) {
  const [voices, setVoices] = useState<AiVoice[] | null>(null)
  const [open, setOpen] = useState(false)
  const voters = Object.values(human).reduce((a, b) => a + b, 0)
  const humanTop = top(human)
  const split = ai && humanTop && voters >= MIN_VOTERS_TO_COMPARE && top(ai.counts) !== null && top(ai.counts) !== humanTop
  const nameOf = (id: number) => options.find(o => o.id === id)?.name ?? ''

  const toggle = async () => {
    setOpen(!open)
    if (!voices) setVoices(await loadAiVoices(marketId))
  }

  return (
    <div style={{ marginBottom: '10px' }}>
      <div style={{ display: 'flex', gap: '12px', fontSize: '11px', fontWeight: 'bold', marginBottom: '8px' }}>
        {ai && <span style={{ color: AI_COLOR }}>🤖 AI{ai.total}人</span>}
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
            {open ? '閉じる' : '💬 AIたちの言い分を見る'}
          </button>
          {open && (
            <div style={{ marginTop: '8px' }}>
              {voices === null && <div style={{ fontSize: '12px', color: '#64748b' }}>読み込み中…</div>}
              {[...(voices ?? [])].sort((a, b) => order(a) - order(b)).map(v => {
                const p = personaLabel(v.persona_key)
                return (
                  <div key={v.persona_key} style={{ display: 'flex', gap: '8px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <div style={{ fontSize: '20px', lineHeight: 1.2 }}>{p.icon}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>
                        <strong style={{ color: '#1e293b' }}>{p.name}</strong> {p.style} → <strong style={{ color: AI_COLOR }}>{nameOf(v.option_id)}</strong>
                      </div>
                      <div style={{ fontSize: '12px', lineHeight: 1.5 }}>{v.reason}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px' }}>「AI{ai.total}人」はAIによる予想で、実際の世論ではありません。</div>
        </>
      )}
    </div>
  )
}

function order(v: AiVoice): number {
  const i = MAIN_PERSONAS.findIndex(p => p.key === v.persona_key)
  return i === -1 ? MAIN_PERSONAS.length : i
}
