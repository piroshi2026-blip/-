import { waitUntil } from '@vercel/functions'
import type { NextApiRequest, NextApiResponse } from 'next'
import { isOnPace } from '../../../lib/ai/budget'
import { castPendingVotes } from '../../../lib/experts/vote'
import { runJudge } from '../../../lib/judge/judge'
import { assertCronAuthorized } from '../../../lib/pdca/cronGuard'
import { createQuickMarket } from '../../../lib/pdca/quickMarket'
import { jstDateString, logPdcaPayload } from '../../../lib/pdca/pdcaHelpers'
import { getServiceSupabase } from '../../../lib/pdca/supabaseAdmin'
import { announceNextResult } from '../../../lib/xbot/resultAnnounce'

export const maxDuration = 300

const DEFAULT_DAILY_MARKETS = 2

async function createMarketIfNeeded() {
  const limit = Number(process.env.PDCA_DAILY_MARKETS ?? DEFAULT_DAILY_MARKETS)
  const { count, error } = await getServiceSupabase()
    .from('markets')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', `${jstDateString()}T00:00:00+09:00`)
  if (error) throw new Error(error.message)
  if ((count ?? 0) >= limit) return { skipped: `今日は${count}問公開済み` }
  return createQuickMarket()
}

async function step(name: string, run: () => Promise<unknown>) {
  try {
    await logPdcaPayload(name, { result: await run() }, true)
  } catch (e) {
    await logPdcaPayload(name, { error: e instanceof Error ? e.message : String(e) }, false)
  }
}

async function runCycle() {
  await Promise.all([
    (async () => {
      await step('pdca_hourly', createMarketIfNeeded)
      await step('expert_vote', () => castPendingVotes(3))
    })(),
    (async () => {
      await step('judge', async () => ((await isOnPace()) ? runJudge(1) : { skipped: '今月のAI費用のペースを超えたため、明日以降に調べる' }))
      await step('x_result', announceNextResult)
    })(),
  ])
}

/**
 * cron-job.org から1日5回（JST 9/12/15/18/21時）呼ばれる、サイト運営の自動処理。
 * 問いの作成（1日2問まで）→ AI有識者の投票、結果の判定（費用のペース内だけ） → Xで発表。
 * 呼び出し元が30秒で待つのをやめるため、先に応答して残りは裏で続ける。結果は pdca_runs に残る。
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!assertCronAuthorized(req, res)) return
  waitUntil(runCycle())
  return res.status(202).json({ started: true })
}
