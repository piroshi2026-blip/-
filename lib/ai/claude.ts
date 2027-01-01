import Anthropic from '@anthropic-ai/sdk'

const DEFAULT_MODEL = 'claude-opus-5-6'
const MAX_RESUMES = 4

type Effort = 'low' | 'medium' | 'high'
type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming

/** AI100人の投票と結果判定に使うモデル。費用を抑えたいときは AI100_MODEL で変更できる。 */
function baseParams(effort: Effort) {
  const model = process.env.AI100_MODEL?.trim() || DEFAULT_MODEL
  return {
    model,
    max_tokens: 16000,
    output_config: { effort },
    // 安全フィルタで断られたとき、別モデルが同じ依頼に答える
    ...(model === DEFAULT_MODEL
      ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
      : {}),
  }
}

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY が未設定です')
  return new Anthropic({ apiKey, timeout: 150_000, maxRetries: 1 })
}

const send = (client: Anthropic, params: Params) => client.beta.messages.stream(params).finalMessage()

function textOf(content: Anthropic.Beta.Messages.BetaContentBlock[]): string {
  return content.map(b => (b.type === 'text' ? b.text : '')).join('')
}

/** 決まった形の JSON で答えさせる。値の妥当性は呼び出し側で確認すること。 */
export async function askJson<T>(opts: {
  system: string
  user: string
  schema: Record<string, unknown>
  effort?: Effort
}): Promise<T> {
  const base = baseParams(opts.effort ?? 'medium')
  const message = await send(getClient(), {
    ...base,
    output_config: { ...base.output_config, format: { type: 'json_schema', schema: opts.schema } },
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
  maxSearches?: number
}): Promise<{ report: string; sources: Source[] }> {
  const client = getClient()
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: opts.user }]
  const sources = new Map<string, Source>()
  let report = ''

  for (let i = 0; i <= MAX_RESUMES; i++) {
    const message = await send(client, {
      ...baseParams('medium'),
      system: opts.system,
      messages,
      // 検索結果の URL を応答から直接取り出すため、結果を加工しない基本版を使う
      tools: [{
        type: 'web_search_20250305',
        name: 'web_search',
        max_uses: opts.maxSearches ?? 5,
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
