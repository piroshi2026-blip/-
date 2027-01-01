import { useState } from 'react'
import { GROUP_NAMES, MAIN_PERSONAS, personaLabel } from '../lib/ai100/personas'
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

  const isMain = (v: AiVoice) => MAIN_PERSONAS.some(p => p.key === v.persona_key)
  const mains = (voices ?? []).filter(isMain).sort((a, b) => order(a) - order(b))
  const others = (voices ?? []).filter(v => !isMain(v))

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
              {[
                { title: `🎓 ${GROUP_NAMES.main}10人`, note: '成績を「ランク」で公開しています', list: mains },
                { title: `🏘️ ${GROUP_NAMES.crowd}の声`, note: '90人の中から一部を紹介', list: others },
              ].map(g => g.list.length > 0 && (
                <div key={g.title}>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#1e293b', marginTop: '12px' }}>
                    {g.title} <span style={{ fontSize: '10px', fontWeight: 'normal', color: '#64748b' }}>{g.note}</span>
                  </div>
                  {g.list.map(v => <Voice key={v.persona_key} voice={v} answer={nameOf(v.option_id)} />)}
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: '10px', color: '#64748b', marginTop: '6px' }}>「AI{ai.total}人」は、日本の年代・働き方・地域の割合に合わせた架空の人たちです。AIによる予想で、実際の世論ではありません。</div>
        </>
      )}
    </div>
  )
}

function Voice({ voice, answer }: { voice: AiVoice; answer: string }) {
  const p = personaLabel(voice.persona_key)
  return (
    <div style={{ display: 'flex', gap: '10px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
      <div aria-hidden style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#f5f3ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>{p.icon}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e293b' }}>{p.name} <span style={{ fontSize: '10px', fontWeight: 'normal', color: '#64748b' }}>{p.style}</span></div>
        <div style={{ fontSize: '11px', fontWeight: 'bold', color: AI_COLOR }}>→ {answer}</div>
        <div style={{ fontSize: '12px', lineHeight: 1.5 }}>{voice.reason}</div>
      </div>
    </div>
  )
}

function order(v: AiVoice): number {
  return MAIN_PERSONAS.findIndex(p => p.key === v.persona_key)
}
