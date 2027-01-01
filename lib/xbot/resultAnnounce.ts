import { isAutoPostEnabled, postPromotionTweet } from '../pdca/postX'
import { getPublicBaseUrl } from '../pdca/pdcaHelpers'
import { getServiceSupabase } from '../pdca/supabaseAdmin'
import { answersOf, isMajorityRule, type JudgmentKind } from '../judge/rules'

const FRESH_DAYS = 3

type Row = {
  id: number
  kind: JudgmentKind
  is_followup: boolean
  option_id: number | null
  extra_option_ids?: number[]
  markets: {
    title: string
    description?: string | null
    market_options: { id: number; name: string }[]
    ai_market_summary: { counts: Record<string, number>; total: number } | null
  }
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** X の数え方での長さ（全角は2）。上限は280 */
const weight = (s: string) => [...s].reduce((n, c) => n + (c.codePointAt(0)! > 0x10ff ? 2 : 1), 0)

/** 事実を取り違えないよう、文面はAIに書かせず決まった形で作る。長すぎるときは問いの題名、正解の順に縮める */
export function buildResultTweet(row: Row, baseUrl: string): string {
  for (const titleLength of [50, 40, 30]) {
    const text = compose(row, baseUrl, titleLength)
    if (weight(text) <= 280) return text
  }
  return compose(row, baseUrl, 15, 32)
}

/** 正解は1行に1つ。5つ以上なら3つまで出し、残りは件数だけにする */
function answerLines(names: string[], budget: number): string[] {
  if (names.length === 1) return [`→ ${cut(names[0], 24)}`]
  const shown = names.length > 4 ? names.slice(0, 3) : names
  const length = Math.floor(budget / shown.length)
  return [...shown.map(n => `→ ${cut(n, length)}`), ...(names.length > shown.length ? [`ほか${names.length - shown.length}件`] : [])]
}

function compose(row: Row, baseUrl: string, titleLength: number, answerBudget = 56): string {
  const { title, market_options, ai_market_summary: ai } = row.markets
  const name = (id: number | null) => market_options.find(o => o.id === id)?.name ?? ''
  const answers = answersOf(row)
  const head = row.kind === 'opinion' ? '🗳️【みんなの意見・締切】'
    : row.kind === 'ai_verdict' ? '🤖【AI判定】本当の結果は後日答え合わせ'
      : row.is_followup ? '📣【答え合わせ】'
        : isMajorityRule(row.markets.description) ? '🗳️【最多票で決定】' : '✅【結果確定】'
  const lines = [head, `「${cut(title, titleLength)}」`, '']
  if (row.kind !== 'opinion') lines.push(...answerLines(answers.map(name), answerBudget))
  if (ai) {
    if (row.kind === 'confirmed') {
      const hit = answers.reduce((sum, id) => sum + (ai.counts[String(id)] ?? 0), 0)
      lines.push(`AI有識者${ai.total}人のうち的中は${hit}人${hit < ai.total / 3 ? '。AIの予想は外れました！' : ''}`)
    } else {
      const [topId, n] = Object.entries(ai.counts).sort((a, b) => b[1] - a[1])[0]
      lines.push(`AI有識者${ai.total}人の最多は「${cut(name(Number(topId)), 20)}」${n}人`)
    }
  }
  lines.push('', baseUrl ? `理由はこちら ${baseUrl}` : '理由はヨソるで', '#ヨソる')
  return lines.join('\n')
}

/** 公開から3日以内で、まだXに出していない結果を1件投稿する */
export async function announceNextResult(): Promise<{ tweetId: string | null; text?: string; skipped?: string }> {
  if (!isAutoPostEnabled()) return { tweetId: null, skipped: 'X投稿が無効' }
  const sb = getServiceSupabase()
  const { data, error } = await sb
    .from('market_judgments')
    .select('id, kind, is_followup, option_id, extra_option_ids, markets(title, description, market_options(id, name), ai_market_summary(counts, total))')
    .eq('status', 'published')
    .neq('kind', 'undeterminable')
    .is('announced_at', null)
    .gt('published_at', new Date(Date.now() - FRESH_DAYS * 86_400_000).toISOString())
    .order('published_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  const row = (data as unknown as Row[])[0]
  if (!row) return { tweetId: null, skipped: '発表する結果なし' }

  // 二重投稿を防ぐため、投稿する前に印をつける
  const claim = await sb.from('market_judgments').update({ announced_at: new Date().toISOString() }).eq('id', row.id).is('announced_at', null).select('id')
  if (claim.error) throw new Error(claim.error.message)
  if (claim.data.length === 0) return { tweetId: null, skipped: '投稿済み' }
  const text = buildResultTweet(row, getPublicBaseUrl())
  const { id } = await postPromotionTweet(text)
  return { tweetId: id, text }
}
