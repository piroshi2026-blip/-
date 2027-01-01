/** 判定の決まりごと。画面表示とサーバーの両方で使う。 */

export type QuestionType = 'fact' | 'opinion'
export type JudgmentKind = 'confirmed' | 'ai_verdict' | 'opinion' | 'undeterminable'
export type JudgePlan = 'opinion' | 'ai_then_fact' | 'fact'

const DAY = 86_400_000
/** 締切から結果が出るまでがこれより長い問いは、締切時点でAIが判定し、後日答え合わせをする */
const LONG_WAIT_DAYS = 60
const RETRY_DAYS = 4
const MAX_ATTEMPTS = 3
const MIN_CONFIDENCE = 80

type MarketDates = { end_date: string; resolution_date?: string | null }

/** 判定日。未設定なら締切の21日後 */
export function resolutionDate(m: MarketDates): Date {
  return m.resolution_date ? new Date(m.resolution_date) : new Date(new Date(m.end_date).getTime() + 21 * DAY)
}

export function judgePlan(m: MarketDates, type: QuestionType): JudgePlan {
  if (type === 'opinion') return 'opinion'
  const wait = resolutionDate(m).getTime() - new Date(m.end_date).getTime()
  return wait > LONG_WAIT_DAYS * DAY ? 'ai_then_fact' : 'fact'
}

/** 「最多のものを正解とします」のように、票の数で正解を決めると予告している問いか */
export function isMajorityRule(description?: string | null): boolean {
  return /(最多|最も[^。\n]{0,8}多|一番多)[^。\n]*(正解|正答)/.test(description ?? '')
}

/**
 * 最多の選択肢を選ぶ。選んだ人の数で比べ、並んだら賭けたポイントの合計で比べる。
 * それでも並んだら、並んだものをすべて正解とする。票がなければ null。
 */
export function pickMajority(bets: { user_id: string; market_option_id: number; amount: number }[]): { optionIds: number[]; people: number; tiedOnPeople: boolean } | null {
  const tally = new Map<number, { users: Set<string>; points: number }>()
  for (const b of bets) {
    const t = tally.get(b.market_option_id) ?? { users: new Set<string>(), points: 0 }
    t.users.add(b.user_id)
    t.points += b.amount
    tally.set(b.market_option_id, t)
  }
  const ranked = [...tally].sort(([, a], [, b]) => b.users.size - a.users.size || b.points - a.points)
  if (ranked.length === 0) return null
  const [, top] = ranked[0]
  const samePeople = ranked.filter(([, t]) => t.users.size === top.users.size)
  const winners = samePeople.filter(([, t]) => t.points === top.points)
  return { optionIds: winners.map(([id]) => id), people: top.users.size, tiedOnPeople: samePeople.length > 1 }
}

/** 最初の判定を始める日時 */
export function judgeStartsAt(m: MarketDates, type: QuestionType): Date {
  return judgePlan(m, type) === 'fact' ? resolutionDate(m) : new Date(m.end_date)
}

/** 同じ運営元のページを1件と数えるための名前（news.example.co.jp → example.co.jp） */
export function siteOf(url: string): string {
  const parts = new URL(url).hostname.toLowerCase().split('.')
  const last = parts[parts.length - 1]
  const secondLevel = parts.length > 2 && last.length === 2 && /^(co|ne|or|go|ac|ed|lg|gr|com|org|net|gov)$/.test(parts[parts.length - 2])
  return parts.slice(secondLevel ? -3 : -2).join('.')
}

/** 正解の選択肢すべて。正解がなければ空 */
export function answersOf(r: { option_id: number | null; extra_option_ids?: number[] | null }): number[] {
  return r.option_id === null ? [] : [r.option_id, ...(r.extra_option_ids ?? [])]
}

export type Finding = {
  outcome: 'happened' | 'not_yet' | 'unclear'
  optionId: number | null
  confidence: number
  evidence: { url: string; title?: string }[]
}

/** 「記事名 — 配信サイト名」から記事名だけを取り出す */
function articleName(title = ''): string {
  return title.normalize('NFKC').split(/\s+[—–|-]\s+/)[0].replace(/\s/g, '')
}

/** 運営元も記事も違う根拠が2つあるか。同じ記事が別サイトに転載されたものは、裏が取れたと数えない */
export function hasIndependentEvidence(evidence: Finding['evidence']): boolean {
  const items = evidence.map(e => ({ site: siteOf(e.url), name: articleName(e.title) }))
  return items.some((a, i) => items.slice(i + 1).some(b => a.site !== b.site && (!a.name || a.name !== b.name)))
}

export type Decision =
  | { action: 'propose'; kind: 'confirmed' | 'ai_verdict' | 'undeterminable' }
  | { action: 'retry'; at: Date }

/**
 * 調査結果から判定を決める。
 * 確定結果にできるのは「結果が出た」とAIが十分な自信で答え、かつ別々のサイトの別の記事2つ以上の根拠があるときだけ。
 */
export function decide(f: Finding, ctx: { plan: 'fact' | 'ai_then_fact'; attempts: number; now: Date; dueAt: Date }): Decision {
  if (f.outcome === 'happened' && f.optionId !== null && f.confidence >= MIN_CONFIDENCE && hasIndependentEvidence(f.evidence)) {
    return { action: 'propose', kind: 'confirmed' }
  }
  if (ctx.plan === 'ai_then_fact' && ctx.now < ctx.dueAt && f.optionId !== null) {
    return { action: 'propose', kind: 'ai_verdict' }
  }
  if (ctx.attempts + 1 < MAX_ATTEMPTS) {
    return { action: 'retry', at: new Date(ctx.now.getTime() + RETRY_DAYS * DAY) }
  }
  return { action: 'propose', kind: 'undeterminable' }
}
