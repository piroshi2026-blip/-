import { jstDateString } from '../pdca/jstDate'
import { getServiceSupabase } from '../pdca/supabaseAdmin'

/** AI有識者の投票と結果判定に使う、1か月の上限（ドル） */
const DEFAULT_MONTHLY_USD = 5
const LOG_KIND = 'ai_cost'

export function monthlyLimitUsd(): number {
  const n = Number(process.env.AI_MONTHLY_USD)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MONTHLY_USD
}

/** 今月（日本時間）使った金額 */
export async function spentThisMonthUsd(): Promise<number> {
  const { data, error } = await getServiceSupabase()
    .from('pdca_runs')
    .select('usd:payload->usd')
    .eq('payload->>kind', LOG_KIND)
    .gte('created_at', `${jstDateString().slice(0, 7)}-01T00:00:00+09:00`)
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(`AI費用の記録を読めません: ${error.message}`)
  return (data as unknown as { usd: number }[]).reduce((sum, r) => sum + Number(r.usd), 0)
}

export async function recordSpend(model: string, usd: number): Promise<void> {
  const { error } = await getServiceSupabase().from('pdca_runs').insert({ ok: true, payload: { kind: LOG_KIND, model, usd } })
  if (error) throw new Error(`AI費用を記録できません: ${error.message}`)
}

export async function assertWithinBudget(): Promise<void> {
  const limit = monthlyLimitUsd()
  if ((await spentThisMonthUsd()) >= limit) throw new Error(`今月のAI費用が上限（${limit}ドル）に達したため止めています`)
}

/** 上限を月の日数で割ったペースに収まっているか。月の前半で使い切らないための目安 */
export async function isOnPace(): Promise<boolean> {
  const [year, month, day] = jstDateString().split('-').map(Number)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return (await spentThisMonthUsd()) < (monthlyLimitUsd() * day) / days
}
