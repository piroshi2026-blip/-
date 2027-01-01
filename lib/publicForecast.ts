import { supabase } from './supabaseClient'
import type { JudgmentKind, QuestionType } from './judge/rules'

export type AiSummary = { market_id: number; question_type: QuestionType; counts: Record<string, number>; total: number }
export type PublicJudgment = {
  id: number
  market_id: number
  kind: JudgmentKind
  option_id: number | null
  /** 正解が複数あるときの、option_id 以外の正解 */
  extra_option_ids: number[]
  is_followup: boolean
  confidence: number | null
  summary: string
  details: { option_id: number; text: string }[]
  evidence: { url: string; title: string; point: string }[]
  published_at: string
}
export type AiVoice = { persona_key: string; is_main: boolean; option_id: number; reason: string }
export type AiRecord = { persona_key: string; total: number; hits: number; streak: number; points: number }
/** 問いID → 選択肢ID → 投票した人数 */
export type HumanVotes = Record<string, Record<string, number>>

/** 人の票は人数だけを集計した関数から読む（誰の票かは公開しない） */
export async function loadHumanVotes(): Promise<HumanVotes> {
  const { data } = await supabase.rpc('human_votes')
  const votes: HumanVotes = {}
  for (const r of (data ?? []) as { market_id: number; option_id: number; voters: number }[]) {
    ;(votes[r.market_id] ??= {})[r.option_id] = Number(r.voters)
  }
  return votes
}

export async function loadAiSummaries(marketIds: number[]): Promise<Record<string, AiSummary>> {
  if (marketIds.length === 0) return {}
  const { data } = await supabase.from('ai_market_summary').select('market_id, question_type, counts, total').in('market_id', marketIds)
  return Object.fromEntries(((data ?? []) as AiSummary[]).map(s => [s.market_id, s]))
}

const JUDGMENT_COLUMNS = 'id, market_id, kind, option_id, extra_option_ids, is_followup, confidence, summary, details, evidence, published_at'

/** 新しく公開された順の判定 */
export async function loadRecentJudgments(limit: number): Promise<PublicJudgment[]> {
  const { data } = await supabase.from('market_judgments').select(JUDGMENT_COLUMNS).eq('status', 'published').order('published_at', { ascending: false }).limit(limit)
  return (data ?? []) as PublicJudgment[]
}

export async function loadAiVoices(marketId: number): Promise<AiVoice[]> {
  const { data } = await supabase.from('ai_votes').select('persona_key, is_main, option_id, reason').eq('market_id', marketId).not('reason', 'is', null)
  return (data ?? []) as AiVoice[]
}

export async function loadAiRecords(): Promise<AiRecord[]> {
  const { data } = await supabase.from('ai_records').select('persona_key, total, hits, streak, points')
  return ((data ?? []) as AiRecord[]).map(r => ({ ...r, total: Number(r.total), hits: Number(r.hits), streak: Number(r.streak), points: Number(r.points) }))
}
