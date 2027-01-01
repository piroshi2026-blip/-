import Anthropic from '@anthropic-ai/sdk'

import { assertWithinBudget, recordSpend } from './budget'

/** 投票・分類・検索は安いモデル、正解を決めるところだけ賢いモデルを使う */
const CHEAP = 'claude-haiku-5-5'
const CAREFUL = 'claude-sonnet-5-6'
type Model = typeof CHEAP | typeof CAREFUL

/** 100万トークンあたりのドル */
const PRICE: Record<Model, { input: number; output: number }> = {
  [CHEAP]: { input: 0.1, output: 0.5 },
  [CAREFUL]: { input: 2, output: 10 },
}
/** 安いモデルは、入力が10万トークンを超えると高くなる */
const CHEAP_LONG = { input: 0.5, output: 2.5 }
const LONG_PROMPT = 100_000
const SEARCH_USD = 0.01
const MAX_RESUMES = 2
const MAX_SEARCHES = 3

type Params = Omit<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, 'model' | 'max_tokens'>

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY が未設定です')
  return new Anthropic({ apiKey, timeout: 150_000, maxRetries: 1 })
}

export function costUsd(model: Model, usage: Anthropic.Beta.Messages.BetaUsage): number {
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
  const price = model === CHEAP && input > LONG_PROMPT ? CHEAP_LONG : PRICE[model]
  return (input * price.input + usage.output_tokens * price.output) / 1_000_000 + (usage.server_tool_use?.web_search_requests ?? 0) * SEARCH_USD
}

/** 月の上限を確かめてから送り、かかった金額を記録する */
async function send(model: Model, params: Params) {
  await assertWithinBudget()
  const message = await getClient().beta.messages.stream({
    model,
    max_tokens: 8000,
    // 安全フィルタで断られたとき、別モデルが同じ依頼に答える（安いモデルは非対応）
    ...(model === CAREFUL ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    ...params,
  }).finalMessage()
  await recordSpend(model, costUsd(model, message.usage))
  return message
}

function textOf(content: Anthropic.Beta.Messages.BetaContentBlock[]): string {
  return content.map(b => (b.type === 'text' ? b.text : '')).join('')
}

/** 決まった形の JSON で答えさせる。値の妥当性は呼び出し側で確認すること。 */
export async function askJson<T>(opts: {
  system: string
  user: string
  schema: Record<string, unknown>
  /** 正解を決めるなど、間違えると困る場面だけ true */
  careful?: boolean
}): Promise<T> {
  const message = await send(opts.careful ? CAREFUL : CHEAP, {
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: opts.schema } },
    system: opts.system,
    messages: [{ role: 'user', content: opts.user }],
  })
  if (message.stop_reason !== 'end_turn') throw new Error(`AIが回答できませんでした（${message.stop_reason}）`)
  return JSON.parse(textOf(message.content)) as T
}

export type Source = { url: string; title: string }

/** Web検索で調べさせる。sources は検索結果に実在した URL だけを返す。 */
export async function research(opts: {
  system: string
  user: string
}): Promise<{ report: string; sources: Source[] }> {
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: opts.user }]
  const sources = new Map<string, Source>()
  let report = ''

  for (let i = 0; i <= MAX_RESUMES; i++) {
    const message = await send(CHEAP, {
      output_config: { effort: 'medium' },
      system: opts.system,
      messages,
      // 検索結果の URL を応答から直接取り出すため、結果を加工しない基本版を使う
      tools: [{
        type: 'web_search_20250305',
        name: 'web_search',
        max_uses: MAX_SEARCHES,
        user_location: { type: 'approximate', country: 'JP', timezone: 'Asia/Tokyo' },
      }],
    })
    for (const block of message.content) {
      if (block.type !== 'web_search_tool_result' || !Array.isArray(block.content)) continue
      for (const r of block.content) sources.set(r.url, { url: r.url, title: r.title })
    }
    report += textOf(message.content)
    if (message.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.Messages.BetaContentBlockParam[] })
      continue
    }
    if (message.stop_reason !== 'end_turn') throw new Error(`調査を完了できませんでした（${message.stop_reason}）`)
    return { report, sources: [...sources.values()] }
  }
  throw new Error('調査が時間内に終わりませんでした')
}
