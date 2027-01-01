import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '../../../lib/adminAuth'
import { monthlyLimitUsd, spentThisMonthUsd } from '../../../lib/ai/budget'
import { castPendingVotes } from '../../../lib/experts/vote'
import { publishJudgment, runJudge } from '../../../lib/judge/judge'
import { getServiceSupabase } from '../../../lib/pdca/supabaseAdmin'

export const maxDuration = 300

const KINDS = ['confirmed', 'ai_verdict', 'opinion', 'undeterminable']

async function updateProposal(id: number, patch: Record<string, unknown>) {
  const { data, error } = await getServiceSupabase().from('market_judgments').update(patch).eq('id', id).eq('status', 'proposed').select('id')
  if (error) throw new Error(error.message)
  if (data.length === 0) throw new Error('承認待ちの判定ではありません')
}

const actions: Record<string, (body: Record<string, any>) => Promise<unknown>> = {
  async list() {
    const { data, error } = await getServiceSupabase()
      .from('market_judgments')
      .select('*, markets(id, title, description, end_date, resolution_date, total_pool, market_options(id, name, pool), ai_market_summary(counts, total))')
      .eq('status', 'proposed')
      .order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    return { mode: process.env.JUDGE_MODE === 'auto' ? 'auto' : 'manual', proposals: data, spentUsd: await spentThisMonthUsd(), limitUsd: monthlyLimitUsd() }
  },
  /** 問い管理から判定を始める。案がなければ、中身が空の案を作る（種類と正解は画面で選ぶ） */
  async open({ marketId }) {
    const sb = getServiceSupabase()
    const id = Number(marketId)
    const market = await sb.from('markets').select('is_resolved').eq('id', id).single()
    if (market.error) throw new Error(market.error.message)
    if (market.data.is_resolved) throw new Error('この問いは確定済みです')
    const { data, error } = await sb.from('market_judgments').select('id').eq('market_id', id).eq('status', 'proposed')
    if (error) throw new Error(error.message)
    if (data.length > 0) return
    const created = await sb.from('market_judgments').insert({ market_id: id, kind: 'undeterminable', status: 'proposed' })
    if (created.error) throw new Error(created.error.message)
  },
  run: () => runJudge(3),
  vote: () => castPendingVotes(3),
  async approve({ id, kind, optionIds, summary }) {
    if (!KINDS.includes(kind)) throw new Error('判定の種類が不正です')
    const hasAnswer = kind === 'confirmed' || kind === 'ai_verdict'
    const answers = hasAnswer && Array.isArray(optionIds) ? [...new Set(optionIds.map(Number))] : []
    if (hasAnswer && answers.length === 0) throw new Error('正解を選んでください')
    await updateProposal(Number(id), {
      kind,
      option_id: answers[0] ?? null,
      extra_option_ids: answers.slice(1),
      summary: String(summary ?? '').trim(),
    })
    await publishJudgment(Number(id))
  },
  /** 案を取り下げ、次の自動処理でもう一度調べる */
  async retry({ id }) {
    const { data, error } = await getServiceSupabase().from('market_judgments').delete().eq('id', Number(id)).eq('status', 'proposed').select('id')
    if (error) throw new Error(error.message)
    if (data.length === 0) throw new Error('承認待ちの判定ではありません')
  },
  async closeEmpty() {
    const { data, error } = await getServiceSupabase().rpc('close_empty_markets')
    if (error) throw new Error(error.message)
    return { closed: data }
  },
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!requireAdmin(req, res)) return
  const name = String(req.body?.action ?? '')
  if (!Object.prototype.hasOwnProperty.call(actions, name)) return res.status(400).json({ error: '不明な操作です' })
  try {
    return res.status(200).json((await actions[name](req.body)) ?? { ok: true })
  } catch (e) {
    return res.status(500).json({ error: e instanceof Error ? e.message : String(e) })
  }
}
