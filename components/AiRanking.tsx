import { useEffect, useState } from 'react'
import { GROUP_NAMES, MAIN_PERSONAS } from '../lib/ai100/personas'
import { loadAiRecords, type AiRecord } from '../lib/publicForecast'

/** AI予想師10人の成績表 */
export function AiRanking() {
  const [records, setRecords] = useState<Record<string, AiRecord>>({})
  useEffect(() => {
    loadAiRecords().then(rows => setRecords(Object.fromEntries(rows.map(r => [r.persona_key, r]))))
  }, [])
  const rate = (key: string) => (records[key] ? records[key].hits / records[key].total : -1)
  const rows = [...MAIN_PERSONAS].sort((a, b) => rate(b.key) - rate(a.key) || (records[b.key]?.total ?? 0) - (records[a.key]?.total ?? 0))

  return (
    <section style={{ marginTop: '24px' }}>
      <h2 style={{ textAlign: 'center', fontSize: '20px', fontWeight: 900, margin: '0 0 4px', color: '#6d28d9' }}>🤖 {GROUP_NAMES.main}の成績</h2>
      <p style={{ textAlign: 'center', fontSize: '11px', color: '#64748b', margin: '0 0 12px' }}>本当の結果が出た問いだけで数えています</p>
      <div style={{ border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', background: '#fff' }}>
        {rows.map(p => {
          const r = records[p.key]
          return (
            <div key={p.key} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ fontSize: '24px' }}>{p.icon}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ fontSize: '14px' }}>{p.name}</strong>
                <div style={{ fontSize: '11px', color: '#64748b' }}>{p.style}（{p.area}・{p.job}）{r && r.streak >= 2 ? ` ・🔥${r.streak}連続的中` : ''}</div>
              </div>
              <div style={{ textAlign: 'right', fontWeight: 900, fontSize: '16px', color: '#6d28d9' }}>
                {r ? `${Math.round((r.hits / r.total) * 100)}%` : '—'}
                <div style={{ fontSize: '10px', fontWeight: 'normal', color: '#64748b' }}>{r ? `${r.total}問中${r.hits}問` : '結果待ち'}</div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
