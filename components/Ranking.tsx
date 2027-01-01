import { useEffect, useState } from 'react'
import { EXPERTS } from '../lib/experts/experts'
import { loadAiRecords, type AiRecord } from '../lib/publicForecast'

const START_POINTS = 1000
const MEDALS = ['👑', '🥈', '🥉']
const ROW_COLORS = ['#fef3c7', '#fefce8', '#fffbf0']

type User = { id: string; username: string | null; point_balance: number }
type Row = { key: string; name: string; note: string; points: number; isMe: boolean; isAi: boolean }

/** 人とAI有識者を、ポイント順に並べた1つのランキング。AIには必ず印をつける */
export function Ranking({ users, myId }: { users: User[]; myId?: string }) {
  const [records, setRecords] = useState<Record<string, AiRecord>>({})
  useEffect(() => {
    loadAiRecords().then(rows => setRecords(Object.fromEntries(rows.map(r => [r.persona_key, r]))))
  }, [])

  const rows: Row[] = [
    ...users.map(u => ({ key: u.id, name: u.username || '名無しさん', note: '', points: u.point_balance, isMe: u.id === myId, isAi: false })),
    ...EXPERTS.map(e => {
      const r = records[e.key]
      const result = r ? `${r.total}問中${r.hits}問的中${r.streak >= 2 ? `・🔥${r.streak}連続` : ''}` : '結果待ち'
      return { key: e.key, name: `${e.icon} ${e.name}`, note: `${e.field}・${result}`, points: r?.points ?? START_POINTS, isMe: false, isAi: true }
    }),
  ].sort((a, b) => b.points - a.points || Number(a.isAi) - Number(b.isAi))

  return (
    <>
      <div style={{ border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', background: '#fff' }}>
        {rows.map((r, i) => (
          <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: i < 3 ? '16px' : '12px 16px', borderBottom: '1px solid #f1f5f9', background: ROW_COLORS[i] ?? (r.isMe ? '#eff6ff' : '#fff') }}>
            <div style={{ width: '40px', fontSize: i < 3 ? '26px' : '16px', textAlign: 'center', fontWeight: 'bold', color: '#64748b' }}>{MEDALS[i] ?? i + 1}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ fontSize: i < 3 ? '15px' : '13px' }}>{r.name}</strong>
              {r.isAi && <span style={{ fontSize: '10px', marginLeft: '6px', padding: '1px 6px', borderRadius: '6px', background: '#ede9fe', color: '#6d28d9', fontWeight: 'bold' }}>AI</span>}
              {r.isMe && <span style={{ fontSize: '10px', marginLeft: '5px', color: '#2563eb', fontWeight: 'bold' }}>(あなた)</span>}
              {r.note && <div style={{ fontSize: '10px', color: '#64748b' }}>{r.note}</div>}
            </div>
            <div style={{ fontWeight: 900, fontSize: i < 3 ? '16px' : '14px', color: '#475569' }}>{r.points.toLocaleString()} <span style={{ fontSize: '11px', fontWeight: 'normal' }}>pt</span></div>
          </div>
        ))}
      </div>
      <p style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.6 }}>「AI」は架空の有識者です。1000ptから始め、1問に100ptずつ賭けたとして計算します。みなさんの配当には影響しません。</p>
    </>
  )
}
