import { Request, Response } from 'express'
import { getVocabulary, getVocabularyById, getRandomVocabulary, getTrainingStats } from '../services/vocabulary.service'
import { getWordScoreList, getWordScoreSummary } from '../services/word-score.service'
import { lookupWordEnrichment, toWordEnrichmentFullView } from '../data/vocabulary/enrichment'
import { getEmoji } from '../utils/emojiMap'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type { RandomCountQuery, VocabListQuery, WordScoresQuery } from '../validation/schemas'

export async function getVocabularyListHandler(req: Request, res: Response) {
  try {
    const { page, limit } = validatedQuery<VocabListQuery>(res)

    const words = await getVocabulary(page, limit)
    
    const formattedWords = words.map(word => ({
      id: word.id,
      word: word.word,
      meaning: word.meaning,
      phonetic: word.phonetic || '',
      image: getEmoji(word.word),
      imageUrl: word.imageUrl,
      example: word.exampleSentence
    }))
    
    res.status(200).json({ success: true, data: formattedWords })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getWordEnrichmentHandler(req: Request, res: Response) {
  try {
    const word = String(req.params.word || '').trim()
    if (!word) {
      return res.status(400).json({ success: false, error: '缺少单词' })
    }
    // 完整词条超集：旧四字段恒在 + meaningZh/examples/freq 等新字段透传
    const data = toWordEnrichmentFullView(lookupWordEnrichment(word))
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getVocabularyDetailHandler(req: Request, res: Response) {
  try {
    const { id } = req.params

    const word = await getVocabularyById(id)
    
    if (!word) {
      return res.status(404).json({ success: false, error: 'Word not found' })
    }
    
    const formattedWord = {
      id: word.id,
      word: word.word,
      meaning: word.meaning,
      phonetic: word.phonetic || '',
      image: getEmoji(word.word),
      imageUrl: word.imageUrl,
      example: word.exampleSentence
    }
    
    res.status(200).json({ success: true, data: formattedWord })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getRandomWordsHandler(req: Request, res: Response) {
  try {
    const { count } = validatedQuery<RandomCountQuery>(res)

    const words = await getRandomVocabulary(count)
    
    const formattedWords = words.map(word => ({
      id: word.id,
      word: word.word,
      meaning: word.meaning,
      phonetic: word.phonetic || '',
      image: getEmoji(word.word),
      imageUrl: word.imageUrl,
      example: word.exampleSentence
    }))
    
    res.status(200).json({ success: true, data: formattedWords })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getStatsHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })

    const stats = await getTrainingStats(userId)
    res.status(200).json({ success: true, data: stats })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getWordScoresHandler(req: Request, res: Response) {
  try {
    const learnerId = req.learnerId
    if (!learnerId) return res.status(409).json({ success: false, error: '请先添加学生' })

    const { limit, offset, search, ids } = validatedQuery<WordScoresQuery>(res)
    const idList = [
      ...new Set((ids ?? '').split(',').map(id => id.trim()).filter(id => id.length > 0))
    ].slice(0, 50)
    const [summary, list] = await Promise.all([
      getWordScoreSummary(learnerId),
      getWordScoreList(learnerId, { limit, offset, search, ids: idList })
    ])

    res.status(200).json({
      success: true,
      data: {
        summary,
        words: list.words,
        pagination: { total: list.total, limit, offset }
      }
    })
  } catch (error) {
    internalError(res, error)
  }
}
