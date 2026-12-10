import prisma from '../prisma/client'
import { runSerializable } from '../prisma/tx'
import { builtinArticles, findBuiltinArticle } from '../data/practice-articles'
import {
  splitPieces,
  splitSentences,
  articleKeyFor,
  pickDueSentences,
  planSentenceEdit,
  sentenceIsDue,
  type SentenceDraft
} from './typing-logic'
import { cardInputFrom, scheduleCard } from './typing-schedule'
import { fsrsWriteFields } from './review-engine.service'
import { markSentenceContentWrong } from './typing.service'

/** 用户自建文章已移除；文章练习只服务内置教材短文。 */

export interface ArticleSentenceView {
  index: number
  text: string
  translation: string
  articleKey: string
  title: string
  practiceCount: number
  due: string | null
  fsrsState: string
  recentLapse: boolean
}

export function pairArticleSentences(body: string, translation: string): SentenceDraft[] {
  const sentences = splitSentences(body)
  const translated = translation ? splitPieces(translation) : []
  const paired = translated.length === sentences.length ? translated : []
  return sentences.map((text, index) => ({
    text,
    translation: paired[index] || ''
  }))
}

async function writeSentencePlan(
  learnerId: string,
  articleKey: string,
  plan: ReturnType<typeof planSentenceEdit<{
    sentenceIndex: number
    text: string
    practiceCount: number
    correctCount: number
    lastPractice: Date | null
    due: Date | null
    stability: number
    difficulty: number
    reps: number
    lapses: number
    fsrsState: string
    lastReview: Date | null
    retrievability: number
    recentLapse: boolean
  }>>
) {
  await prisma.$transaction(async (tx) => {
    await tx.articleSentenceCard.deleteMany({ where: { learnerId, articleKey } })
    const data = [
      ...plan.kept.map(item => ({
        learnerId,
        articleKey,
        sentenceIndex: item.sentenceIndex,
        text: item.card.text,
        translation: item.translation,
        practiceCount: item.card.practiceCount,
        correctCount: item.card.correctCount,
        lastPractice: item.card.lastPractice,
        due: item.card.due,
        stability: item.card.stability,
        difficulty: item.card.difficulty,
        reps: item.card.reps,
        lapses: item.card.lapses,
        fsrsState: item.card.fsrsState,
        lastReview: item.card.lastReview,
        retrievability: item.card.retrievability,
        recentLapse: item.card.recentLapse
      })),
      ...plan.reset.map(item => ({
        learnerId,
        articleKey,
        sentenceIndex: item.sentenceIndex,
        text: item.text,
        translation: item.translation
      }))
    ]
    if (data.length) await tx.articleSentenceCard.createMany({ data })
  })
}

async function ensureSentenceCards(learnerId: string, articleKey: string, sentences: SentenceDraft[]) {
  const existing = await prisma.articleSentenceCard.findMany({
    where: { learnerId, articleKey }
  })
  const plan = planSentenceEdit(existing, sentences)
  const moved = plan.kept.some(item =>
    item.sentenceIndex !== item.card.sentenceIndex || item.translation !== item.card.translation
  )
  if (!existing.length || plan.reset.length || plan.retired.length || moved) {
    await writeSentencePlan(learnerId, articleKey, plan)
  }
  return plan
}

function viewSentence(
  articleKey: string,
  title: string,
  index: number,
  text: string,
  translation: string,
  card?: {
    practiceCount: number
    due: Date | null
    fsrsState: string
    recentLapse: boolean
  } | null
): ArticleSentenceView {
  return {
    index,
    text,
    translation,
    articleKey,
    title,
    practiceCount: card?.practiceCount ?? 0,
    due: card?.due ? card.due.toISOString() : null,
    fsrsState: card?.fsrsState ?? 'New',
    recentLapse: card?.recentLapse ?? false
  }
}

async function loadArticleBody(_learnerId: string, id: string): Promise<{
  key: string
  id: string
  title: string
  source: string
  builtin: boolean
  body: string
  translation: string
} | null> {
  const parsed = articleKeyFor(id)
  if (!parsed.builtinKey) return null
  const article = findBuiltinArticle(parsed.builtinKey)
  if (!article) return null
  return {
    key: parsed.key,
    id: parsed.key,
    title: article.title,
    source: article.source,
    builtin: true,
    body: article.body,
    translation: article.translation
  }
}

export async function listArticles(learnerId: string) {
  const cards = await prisma.articleSentenceCard.findMany({
    where: { learnerId, practiceCount: { gt: 0 } },
    select: { articleKey: true, sentenceIndex: true, practiceCount: true, due: true, recentLapse: true }
  })
  const now = Date.now()
  const dueByKey = new Map<string, number>()
  for (const card of cards) {
    if (!sentenceIsDue(card, now)) continue
    dueByKey.set(card.articleKey, (dueByKey.get(card.articleKey) || 0) + 1)
  }

  return builtinArticles.map(article => {
    const key = `builtin:${article.key}`
    return {
      id: key,
      title: article.title,
      sentenceCount: splitSentences(article.body).length,
      createdAt: null as string | null,
      builtin: true,
      source: article.source,
      dueCount: dueByKey.get(key) || 0
    }
  })
}

export async function getArticle(learnerId: string, id: string) {
  const article = await loadArticleBody(learnerId, id)
  if (!article) throw new Error('NOT_FOUND')
  const sentences = pairArticleSentences(article.body, article.translation)
  if (!sentences.length) throw new Error('BAD_INPUT')
  await ensureSentenceCards(learnerId, article.key, sentences)
  const cards = await prisma.articleSentenceCard.findMany({
    where: { learnerId, articleKey: article.key }
  })
  const byIndex = new Map(cards.map(card => [card.sentenceIndex, card]))
  const paired = sentences.some(sentence => sentence.translation)
  return {
    id: article.id,
    title: article.title,
    source: article.source,
    builtin: article.builtin,
    body: article.body,
    translation: paired ? '' : article.translation,
    sourceTranslation: article.translation,
    sentences: sentences.map((sentence, index) =>
      viewSentence(article.key, article.title, index, sentence.text, sentence.translation, byIndex.get(index))
    )
  }
}

export async function getDueArticleSentences(learnerId: string, count: number) {
  const cards = await prisma.articleSentenceCard.findMany({
    where: { learnerId, practiceCount: { gt: 0 } }
  })
  const now = Date.now()
  const due = pickDueSentences(cards, now, cards.length)
  const titles = new Map(builtinArticles.map(article => [`builtin:${article.key}`, article.title]))

  // 用户自建文章已移除；历史卡片不再进入复习队列。
  const visible = due.filter(card => card.articleKey.startsWith('builtin:') && titles.has(card.articleKey))
  const sentences = visible.slice(0, count).map(card => viewSentence(
    card.articleKey,
    titles.get(card.articleKey) || '短文',
    card.sentenceIndex,
    card.text,
    card.translation,
    card
  ))
  return { total: visible.length, sentences }
}

export async function submitSentenceAnswer(
  learnerId: string,
  articleKey: string,
  sentenceIndex: number,
  isCorrect: boolean,
  linear = false
) {
  if (!articleKey || !Number.isInteger(sentenceIndex) || sentenceIndex < 0) throw new Error('BAD_INPUT')
  const parsed = articleKeyFor(articleKey)
  if (!parsed.builtinKey || !findBuiltinArticle(parsed.builtinKey)) throw new Error('NOT_FOUND')
  const row = await prisma.articleSentenceCard.findUnique({
    where: {
      learnerId_articleKey_sentenceIndex: {
        learnerId,
        articleKey: parsed.key,
        sentenceIndex
      }
    }
  })
  if (!row) throw new Error('NOT_FOUND')
  const now = new Date()
  // 线性文章练习不改词汇错词本；只返回本句没写对的词用于提示。
  const wrongWords = isCorrect ? [] : await markSentenceContentWrong(learnerId, row.text, !linear)
  // 文章练习按单元线性推进，不使用记忆曲线：只记录练习次数与最近结果，不写 due/FSRS。
  const updated = linear
    ? await prisma.articleSentenceCard.update({
        where: {
          learnerId_articleKey_sentenceIndex: {
            learnerId,
            articleKey: parsed.key,
            sentenceIndex
          }
        },
        data: {
          practiceCount: { increment: 1 },
          ...(isCorrect ? { correctCount: { increment: 1 } } : {}),
          lastPractice: now,
          recentLapse: !isCorrect
        }
      })
    : await runSerializable(async tx => {
        const current = await tx.articleSentenceCard.findUnique({
          where: {
            learnerId_articleKey_sentenceIndex: {
              learnerId,
              articleKey: parsed.key,
              sentenceIndex
            }
          }
        })
        if (!current) throw new Error('NOT_FOUND')
        return tx.articleSentenceCard.update({
          where: {
            learnerId_articleKey_sentenceIndex: {
              learnerId,
              articleKey: parsed.key,
              sentenceIndex
            }
          },
          data: fsrsWriteFields(scheduleCard(cardInputFrom(current), isCorrect))
        })
      })
  return {
    articleKey: updated.articleKey,
    sentenceIndex: updated.sentenceIndex,
    due: updated.due,
    fsrsState: updated.fsrsState,
    practiceCount: updated.practiceCount,
    recentLapse: updated.recentLapse,
    wrongWords
  }
}

