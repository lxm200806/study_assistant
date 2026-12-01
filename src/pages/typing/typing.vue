<template>
  <view class="desk">
    <view v-if="stage === 'setup'" class="setup">
      <text class="eyebrow">{{ lane === 'article' ? '文章练习' : '拼读练习' }}</text>
      <text class="lede">{{ lane === 'article'
        ? '按单元顺序逐句练习，不使用记忆曲线，也不计入词汇复习进度。'
        : source === 'screen'
          ? '快速筛选：看中文、听发音，写出英文；只测不学，用来快速标出已经会的词。'
          : '有键盘时先学后考：跟写→自测学一遍，再默写或听写检测。有空格时词间单独按空格；小程序仍用输入框。' }}</text>
      <text v-if="lane === 'article'" class="article-book-link" @tap="openArticleBooks">换文章课本 ›</text>

      <BookSwitcher v-if="lane === 'words'" training-type="writing" @change="onBookChange" />

      <template v-if="lane === 'words'">
        <view class="summary" v-if="summary">
          <text>到期 {{ summary.due }}</text>
          <text>新词 {{ summary.unseen }}</text>
          <text>已跳过 {{ summary.skipped }}</text>
        </view>

        <text class="label">词从哪来</text>
        <view class="chips">
          <view
            :class="['chip', source === 'smart' ? 'on' : '']"
            @tap="pickSource('smart')"
          >智能推荐</view>
          <view
            :class="['chip', source === 'screen' ? 'on' : '']"
            @tap="pickSource('screen')"
          >快速筛选</view>
        </view>
        <text class="hint">{{ source === 'screen'
          ? '快速筛选：看中文、听发音，输入英文。一次全对记为已掌握；有错但改对记为待复习；最终没对会显示答案并进入错词本。'
          : '智能推荐：优先到期、薄弱词，新词约 30%；不足时补新词，不再限制每日新词数量。当天写对的词不再重复出现，写错的词会优先补救。' }}</text>
        <text class="hint" v-if="source === 'smart'">新词：跟写 → 自测 → 默写/听写；复习词：自测 → 默写/听写。检测默认默写+听写，可关掉一种；只有检测计入会写。</text>

        <text class="label">本组词数{{ source === 'screen' ? '' : '（含复习）' }}</text>
        <view class="chips">
          <view
            v-for="count in counts"
            :key="count"
            :class="['chip', groupSize === count ? 'on' : '']"
            @tap="groupSize = count"
          >{{ count }}</view>
        </view>
        <text class="hint">{{ source === 'screen'
          ? '这一组要筛选的单词数；筛过的词以后不会再出现在快速筛选里。'
          : '这是本组要练的单词总数，会混合到期、薄弱和新词，不是新学词数。' }}</text>

        <button class="start" :disabled="busy" @tap="startWords">开始</button>
      </template>

      <template v-else>
        <text class="hint">一句一句输入。开始后可随时切换跟写 / 听写。能朗读的句子会出声；译文句数一致时会对照显示。</text>

        <view class="panel">
          <text class="panel-title">短文</text>
          <view v-for="item in articles" :key="item.id" class="article-block">
            <view class="saved-row">
              <text class="saved-name" @tap="startArticle(item.id)">{{ articleLabel(item) }}</text>
              <text class="saved-edit" @tap="beginEdit(item)">{{ item.builtin ? '改编' : '编辑' }}</text>
              <text v-if="item.builtin" class="keycap">示例</text>
              <text v-else class="saved-delete" @tap="removeArticle(item.id)">删除</text>
            </view>
            <text v-if="item.source" class="hint source-line">{{ item.source }}</text>
          </view>
          <input
            class="field"
            v-model="articleTitle"
            placeholder="标题"
            @focus="suspendKeys = true"
            @blur="suspendKeys = false"
          />
          <textarea
            class="area"
            v-model="articleBody"
            placeholder="粘贴英文短文"
            @focus="suspendKeys = true"
            @blur="onArticleFieldBlur"
          />
          <textarea
            class="area"
            v-model="articleTranslation"
            placeholder="译文，可选。句数一致时会逐句对照"
            @focus="suspendKeys = true"
            @blur="onArticleFieldBlur"
          />
          <text v-if="editingId" class="hint">没改动的句子会留下复习进度。改过、拆开、合并或删掉的句子会重新开始。</text>
          <text v-if="editingBuiltin" class="hint">示例原文不会改，保存后成为你自己的一篇。</text>
          <text v-if="editImpact && editImpact.kept && (editImpact.reset || editImpact.retired)" class="hint">这次会保留 {{ editImpact.kept }} 句的进度，{{ editImpact.reset + editImpact.retired }} 句重新开始。</text>
          <button class="ghost" @tap="saveArticle">{{ editingId ? '保存修改' : '保存短文' }}</button>
          <button v-if="editingId" class="ghost" @tap="cancelEdit">取消编辑</button>
          <button class="ghost" @tap="pickArticleFile">从文件导入</button>
        </view>
      </template>

      <view class="panel">
        <text class="panel-title">练习记录</text>
        <StateHint v-if="!historyLoaded" tone="loading" text="正在读取练习记录。" />
        <StateHint
          v-else-if="!hasHistory"
          tone="empty"
          text="完成一组后，这里会显示速度和每天练了多少。"
        />
        <template v-else>
          <text class="label">速度 · 每分钟正确字符</text>
          <view v-if="history.speed.length" class="speed-chart">
            <view v-for="(point, pointIndex) in history.speed" :key="point.at + pointIndex" class="speed-col">
              <view class="speed-bar" :style="{ height: barHeight(point.charsPerMinute) }"></view>
            </view>
          </view>
          <text v-if="history.speed.length" class="hint">最近 {{ history.speed.length }} 组，最高 {{ maxSpeed }}。</text>
          <text v-else class="hint">组次太短时先不画速度，天数仍会计入下面的格子。</text>
          <text class="label">每天练习</text>
          <view class="heat">
            <view v-for="day in history.days" :key="day.date" :class="['heat-cell', 'lv-' + day.level]"></view>
          </view>
          <text class="hint">从左到右是时间先后。颜色越深，这一天完成的词或句子越多。</text>
        </template>
      </view>

      <view class="panel">
        <text class="panel-title">快捷键</text>
        <text class="hint">Mac 用 Option ⌥（或 Control）；Windows 用 Alt。点按某一项后按一个字母即可更换。</text>
        <view v-for="item in shortcutRows" :key="item.action" class="saved-row" @tap="capturing = item.action">
          <text>{{ item.label }}</text>
          <text class="keycap">{{ capturing === item.action ? '按一个键' : '⌥/Ctrl/Alt+' + shortcuts[item.action].toUpperCase() }}</text>
        </view>
        <view class="saved-row" @tap="toggleSound">
          <text>按键轻响</text>
          <text class="keycap">{{ keySound ? '开' : '关' }}</text>
        </view>
        <view class="saved-row" @tap="toggleAutoSpeak">
          <text>自动发音</text>
          <text class="keycap">{{ autoSpeak ? '开' : '关' }}</text>
        </view>
      </view>
    </view>

    <view v-else-if="stage === 'practice'" :class="['practice', isH5 ? 'practice-h5' : '']">
      <view class="progress-track" v-if="isH5">
        <view class="progress-fill" :style="{ width: progressPct + '%' }" />
      </view>
      <view class="topbar">
        <text class="top-meta">{{ progressLabel }}</text>
        <view class="accent-switch">
          <view :class="['mini', accent === 'uk' ? 'on' : '']" @tap="accent = 'uk'">英音</view>
          <view :class="['mini', accent === 'us' ? 'on' : '']" @tap="accent = 'us'">美音</view>
        </view>
        <text class="top-link" @tap="finishEarly">结束</text>
      </view>
      <!-- 学习固定跟写+自测；检测默写/听写可关；快速筛选不显示模式栏 -->
      <view v-if="lane === 'words' && !screenMode" class="practice-rail">
        <view
          v-for="item in learnModes"
          :key="item.key"
          :class="['rail-tab', 'is-on', wordMode === item.key ? 'is-current' : '']"
        >
          <text class="rail-label">{{ item.label }}</text>
        </view>
        <view class="rail-gap" aria-hidden="true" />
        <view
          v-for="item in examModeOptions"
          :key="item.key"
          :class="modeChipClass(item.key)"
          @tap="onWordModeChip(item.key)"
        >
          <text class="rail-label">{{ item.label }}</text>
        </view>
        <view class="rail-gap" aria-hidden="true" />
        <view
          :class="['rail-tab', 'rail-toggle', autoExample ? 'is-picked' : '']"
          @tap="toggleAutoExample"
        >
          <text class="rail-label">播例句</text>
        </view>
        <view
          v-if="isH5"
          :class="['rail-tab', 'rail-toggle', showMeaningZh ? 'is-picked' : '']"
          @tap="toggleMeaningZh"
        >
          <text class="rail-label">汉语解释</text>
        </view>
        <view
          v-if="isH5"
          :class="['rail-tab', 'rail-toggle', showMeaningEn ? 'is-picked' : '']"
          @tap="toggleMeaningEn"
        >
          <text class="rail-label">英文解释</text>
        </view>
      </view>
      <view v-else class="practice-rail">
        <view :class="['rail-tab', articleMode === 'follow' ? 'is-on is-current' : 'is-on']" @tap="switchArticleMode('follow')">
          <text class="rail-label">跟写</text>
        </view>
        <view :class="['rail-tab', articleMode === 'dictation' ? 'is-on is-current' : 'is-on']" @tap="switchArticleMode('dictation')">
          <text class="rail-label">听写</text>
        </view>
      </view>

      <view :class="['prompt', isH5 ? 'prompt-h5' : '']">
        <!-- 文章练习保留标题/指令；单词练习由顶部模式栏指示，不再重复 -->
        <text v-if="promptKicker && lane === 'article'" class="kicker">{{ promptKicker }}</text>

        <template v-if="isH5 && expectedText">
          <view v-if="lane === 'words'" class="word-prompt">
            <view class="prompt-slot prompt-meaning">
              <text v-if="showPromptMeaning && (showMeaningZh || screenMode)" class="meaning-line">{{ promptMeaning }}</text>
            </view>
            <view v-if="!screenMode" class="prompt-slot prompt-english">
              <text
                v-if="showMeaningEn && !dictationMode && currentWord?.englishMeaning"
                class="prompt-english-text"
              >{{ currentWord.englishMeaning }}</text>
            </view>
            <view v-if="!screenMode" class="prompt-slot prompt-phonetic">
              <text v-if="phoneticLine && !dictationMode" class="phonetic">{{ phoneticLine }}</text>
            </view>
            <view class="prompt-slot prompt-word">
              <!-- 单词练习（含短语）：整段跟打，空格当字符 -->
              <TypingWordCore
                ref="wordCoreRef"
                :key="'w' + cardKey"
                :target="expectedText"
                :practice-type="enginePracticeType"
                :is-word-masked="engineMasked"
                :show-word-result="typingShowResult"
                :show-full-word="typingShowFull"
                :font-size="expectedText.includes(' ') ? 40 : 52"
                :active="stage === 'practice' && !committing"
                :key-sound="keySound"
                @update:show-word-result="typingShowResult = $event"
                @complete="onTypingComplete"
                @wrong="onTypingWrong"
                @notice="toast"
              />
            </view>
            <view v-if="dictationMode && !typingShowResult" class="listen-mark" @tap="replay">
              <text class="listen-icon">听</text>
              <text class="listen-copy">听发音，再键盘输入</text>
            </view>
            <text v-if="currentWord?.wrongSource === 'sentence'" class="hint">这个词来自一句没写对的短文。</text>
          </view>

          <template v-else>
            <!-- 短文/句子：词间等空格（passage 逻辑） -->
            <TypingPassageCore
              :key="'p' + cardKey"
              :target="expectedText"
              :font-size="32"
              :active="stage === 'practice' && !committing"
              :key-sound="keySound"
              :is-dictation="dictationMode"
              @complete="onTypingComplete"
              @wrong="onTypingWrong"
            />
            <view v-if="dictationMode && !typingShowResult" class="listen-mark" @tap="replay">
              <text class="listen-icon">听</text>
              <text class="listen-copy">听这一句，再键盘输入</text>
            </view>
          </template>
        </template>

        <template v-else>
          <view v-if="showSpelling && followLive" :class="['live-line', lane === 'article' ? 'sentence' : '']">
            <text v-for="(mark, markIndex) in marks" :key="markIndex" :class="['glyph', mark.kind]">{{ mark.ch }}</text>
          </view>
          <text v-else-if="showSpelling" :class="['big-word', lane === 'article' ? 'sentence' : '']">{{ expectedText }}</text>
          <text v-else-if="lane === 'words' && wordMode === 'recall'" class="big-word meaning">{{ currentWord?.meaning }}</text>
          <view v-else-if="dictationMode" class="listen-mark" @tap="replay">
            <text class="listen-icon">听</text>
            <text class="listen-copy">{{ lane === 'article' ? '听这一句，再输入' : '听发音，再输入' }}</text>
          </view>
          <text v-else class="big-word mask">{{ maskedPrompt }}</text>
          <text v-if="showPhonetic && phoneticLine" class="phonetic">{{ phoneticLine }}</text>
          <text v-if="showMeaningLine" class="meaning-line">{{ meaningLine }}</text>
          <text v-if="firstLetter" class="phonetic">首字母 {{ firstLetter }}</text>
          <text v-if="currentWord?.wrongSource === 'sentence'" class="hint">这个词来自一句没写对的短文。</text>
        </template>
      </view>

      <input
        v-if="!isH5"
        class="answer"
        v-model="userInput"
        :focus="inputArmed"
        :disabled="showResult"
        confirm-type="done"
        :placeholder="placeholder"
        @confirm="onInputConfirm"
      />

      <view class="actions">
        <template v-if="!isH5">
          <button v-if="!showResult" class="start slim" @tap="submit">提交</button>
          <button v-else class="start slim" @tap="nextItem">下一题</button>
        </template>
        <button
          v-if="screenMode && !showResult && !typingShowResult"
          class="ghost slim"
          @tap="giveUpScreen"
        >不会</button>
        <button class="ghost slim" @tap="replay">发音 <text class="btn-hotkey">{{ hotkeyLabel('replay') }}</text></button>
        <template v-if="!screenMode">
          <button v-if="exampleList.length" class="ghost slim" @tap="playExample()">
            例句 <text class="btn-hotkey">{{ hotkeyLabel('example') }}</text>
          </button>
          <button class="ghost slim" @tap="bumpHint">提示 <text class="btn-hotkey">{{ hotkeyLabel('hint') }}</text></button>
          <button v-if="currentWord" class="ghost slim" @tap="toggleFavorite">
            {{ currentWord.favorite ? '已收藏' : '收藏' }}
            <text class="btn-hotkey">{{ hotkeyLabel('favorite') }}</text>
          </button>
          <button v-if="currentWord" class="ghost slim" @tap="toggleMastered">
            {{ currentWord.skipMastered ? '取消跳过' : '已掌握' }}
            <text class="btn-hotkey">{{ hotkeyLabel('mastered') }}</text>
          </button>
        </template>
        <button v-if="fullTranslation" class="ghost slim" @tap="showFullTranslation = !showFullTranslation">译文</button>
      </view>

      <view v-if="showExamplesPanel" class="examples-panel">
        <text class="examples-title">例句</text>
        <view
          v-for="(ex, exIndex) in exampleItems"
          :key="'ex' + exIndex + ex.en"
          :class="['example-row', activeExampleIndex === exIndex ? 'is-active' : '']"
        >
          <view class="example-main" @tap="playExample(ex.en, exIndex)">
            <view class="example-text">
              <text
                v-for="(part, partIndex) in highlightExampleParts(ex.en)"
                :key="'p' + exIndex + partIndex"
                :class="part.hit ? 'ex-hit' : ''"
              >{{ part.text }}</text>
            </view>
            <text v-if="ex.zh" class="example-zh">{{ ex.zh }}</text>
          </view>
          <text class="example-play" @tap="playExample(ex.en, exIndex)">听</text>
        </view>
      </view>

      <view v-if="showResult && !isH5" :class="['result', isCorrect ? 'good' : 'bad']">
        <text class="result-title">{{ isCorrect ? '正确' : '再看一眼' }}</text>
        <text class="result-word">{{ expectedText }}</text>
        <text v-if="!isCorrect && currentWord" class="hint">已记入错词本，之后可用「错词」复习。</text>
        <text v-else-if="!isCorrect && sentenceWrongWords.length" class="hint">这一句没写对的词：{{ sentenceWrongWords.join('、') }}</text>
        <text v-else-if="clearedWrong" class="hint">这一题写对了，已从错词本移出。</text>
        <view v-if="graded.length" class="live-line result-line">
          <text v-for="(mark, index) in graded" :key="'g' + index" :class="['glyph', mark.kind]">{{ mark.ch }}</text>
        </view>
      </view>

      <view v-if="showAside" class="aside">
        <text v-if="currentWord?.englishMeaning && !isH5" class="aside-line">{{ currentWord.englishMeaning }}</text>
        <text v-if="sentenceTranslation" class="aside-line">{{ sentenceTranslation }}</text>
        <text v-else-if="showFullTranslation && fullTranslation" class="aside-line">{{ fullTranslation }}</text>
        <text v-if="currentWord?.note" class="aside-line">注释 {{ currentWord.note }}</text>
        <text v-if="currentWord?.synonyms" class="aside-line">同义 {{ currentWord.synonyms }}</text>
        <text v-if="currentWord?.roots" class="aside-line">词根 {{ currentWord.roots }}</text>
        <text v-if="currentWord?.etymology" class="aside-line">词源 {{ currentWord.etymology }}</text>
        <text v-if="currentWord?.phrases" class="aside-line">搭配 {{ currentWord.phrases }}</text>
      </view>

      <text class="legend">
        <template v-if="isH5">直接键盘输入 · Backspace 回退 · 快捷键见上方按钮</template>
        <template v-else>Enter 提交 · 快捷键见上方按钮</template>
      </text>
    </view>

    <view v-else class="setup done">
      <text class="eyebrow">{{ lane === 'article' ? '这一篇完成' : screenMode ? '这一组筛选完成' : '这一组完成' }}</text>
      <text class="score">{{ lane === 'article' ? sentences.length : words.length }}</text>
      <text class="lede">
        {{ lane === 'article' ? '句' : '个词' }} · 一次写对率 {{ accuracy }}%（{{ correctCount }}/{{ answered.length }} 次）
      </text>
      <text v-if="screenMode" class="hint">
        一次全对记为已掌握，智能推荐以后会跳过；有错但改对记为待复习；最终没对已进入错词本。
        共敲错 {{ typoTotal }} 次、作答 {{ answered.length }} 次。
      </text>
      <text v-else class="hint">
        任何一次敲错都会计入该环节，改正后可继续；共敲错 {{ typoTotal }} 次、作答 {{ answered.length }} 次。
        这里的{{ lane === 'article' ? '句数' : '词数' }}仍是 {{ lane === 'article' ? sentences.length : words.length }}。
      </text>
      <view v-if="missed.length" class="panel">
        <text class="panel-title">{{ screenMode ? '需要继续练的' : '有敲错的' }}</text>
        <text v-for="item in missed" :key="item.id" class="missed">{{ item.label }}</text>
      </view>
      <button class="start" @tap="again">{{ lane === 'article' ? '再练一遍' : '下一组' }}</button>
      <button class="ghost" @tap="backToSetup">返回选择</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import BookSwitcher from '@/components/BookSwitcher.vue'
import StateHint from '@/components/StateHint.vue'
import TypingWordCore from '@/components/typing/TypingWordCore.vue'
import TypingPassageCore from '@/components/typing/TypingPassageCore.vue'
import { WordPracticeType } from '@/typing-engine/types'
import { useVocabularyStore } from '@/stores/vocabulary'
import { screeningAPI, typingAPI } from '@/utils/api'
import { isBrowserH5 } from '@/platform/runtime'
import { openPage } from '@/utils/navigation'
import { requireSubject } from '@/utils/subject'
import { speakPassage, speakSentence, speakText, unlockTtsPlayback } from '@/utils/tts'
import { splitTextForTts } from '@/utils/tts-text'
import {
  answersMatch,
  saveEnabledWordModes,
  type PersistedWordMode
} from '@/utils/typing'
import { unlockTypingAudio } from '@/typing-engine/sounds'
import type { ScreeningQueueData } from '@/types/api-contract'
import type {
  Answered,
  ArticleMode,
  ArticleRow,
  ExamCard,
  ExamMode,
  RejectedToken,
  SentenceItem,
  Stage,
  TypingWord,
  WordMode,
  WordPhase
} from './typing.types'
import { useTypingSetup } from './useTypingSetup'
import {
  EXAM_MODE_ORDER,
  LEARN_MODE_ORDER,
  buildExamQueue,
  learnModesForWord,
  loadExamModes,
  shuffleInPlace
} from './exam-builder'
import { useTypingArticleEditor } from './useTypingArticleEditor'
import { useTypingPreferences } from './useTypingPreferences'
import { useTypingPresentation } from './useTypingPresentation'
import { useTypingSetupOptions } from './useTypingSetupOptions'

const vocabStore = useVocabularyStore()
const isH5 = isBrowserH5()

const stage = ref<Stage>('setup')
const lane = ref<'words' | 'article'>('words')
const wordPhase = ref<WordPhase>('learn')
const enabledExamModes = ref<ExamMode[]>(loadExamModes())
const wordMode = ref<WordMode>('follow')
const articleMode = ref<ArticleMode>('follow')
const learnModes: Array<{ key: WordMode; label: string }> = [
  { key: 'follow', label: '跟写' },
  { key: 'self', label: '自测' }
]
const examModeOptions: Array<{ key: ExamMode; label: string }> = [
  { key: 'recall', label: '默写' },
  { key: 'dictation', label: '听写' }
]

const {
  summary,
  articles,
  historyLoaded,
  history,
  hasHistory,
  maxSpeed,
  refreshSummary,
  refreshArticles,
  refreshHistory,
  localDate,
  barHeight
} = useTypingSetup(wordMode)

const {
  source,
  groupSize,
  counts,
  pickSource
} = useTypingSetupOptions()

const sentenceWrongWords = ref<string[]>([])
const roundStartedAt = ref(0)
const screenMode = ref(false)
const typedChars = ref(0)
const correctChars = ref(0)
const busy = ref(false)
const ready = ref(false)

const words = ref<TypingWord[]>([])
const sentences = ref<SentenceItem[]>([])
const fullTranslation = ref('')
const showFullTranslation = ref(false)
const index = ref(0)
/** 检测阶段：词×模式打散成一题一卡，避免一词先默写再听写 */
const examQueue = ref<ExamCard[]>([])
const examCursor = ref(0)
const userInput = ref('')
const showResult = ref(false)
const isCorrect = ref(false)
const clearedWrong = ref(false)
const hintLevel = ref(0)
const selfVisible = ref(false)
const inputArmed = ref(false)
// US hits the af_heart asset library; UK intentionally exercises tts-cache/bf_emma.
const accent = ref<'us' | 'uk'>('us')
const scopedToBook = ref(false)
const answered = ref<Answered[]>([])
const correctCount = ref(0)
const typoTotal = computed(() =>
  answered.value.reduce((sum, item) => sum + (item.typos ?? 0), 0)
)
const suspendKeys = ref(false)
const activeExampleIndex = ref(-1)
const typingShowResult = ref(false)
const typingShowFull = ref(false)
const committing = ref(false)
const cardKey = ref(0)
const wordCoreRef = ref<{ getTypoCount?: () => number } | null>(null)

const {
  articleTitle,
  articleBody,
  articleTranslation,
  editingId,
  editingBuiltin,
  editImpact,
  beginEdit,
  cancelEdit,
  onArticleFieldBlur,
  saveArticle,
  removeArticle,
  pickArticleFile
} = useTypingArticleEditor({ refreshArticles, suspendKeys })

const {
  shortcuts,
  keySound,
  autoSpeak,
  autoExample,
  showMeaningZh,
  showMeaningEn,
  capturing,
  shortcutRows,
  hotkeyLabel,
  toggleSound,
  toggleAutoSpeak,
  toggleAutoExample,
  toggleMeaningZh,
  toggleMeaningEn
} = useTypingPreferences({
  stage,
  suspendKeys,
  onReplay: () => void replay(),
  onExample: () => void playExample(),
  onFavorite: () => void toggleFavorite(),
  onMastered: () => void toggleMastered(),
  onHint: () => bumpHint(),
  onNextGroup: () => again()
})

let selfTimer: ReturnType<typeof setTimeout> | null = null
let screenRevealTimer: ReturnType<typeof setTimeout> | null = null
let lastAction = 0

const enginePracticeType = WordPracticeType.FollowWrite
const activeArticleId = ref('')
const roundSaved = ref(false)

const {
  currentWord,
  currentSentence,
  expectedText,
  total,
  examModes,
  activeModeChain,
  progressLabel,
  progressPct,
  engineMasked,
  dictationMode,
  maskedPrompt,
  followLive,
  showSpelling,
  marks,
  graded,
  phoneticLine,
  showPhonetic,
  showMeaningLine,
  meaningLine,
  promptMeaning,
  showPromptMeaning,
  firstLetter,
  exampleItems,
  exampleList,
  showExamplesPanel,
  sentenceTranslation,
  showAside,
  promptKicker,
  placeholder,
  accuracy,
  missed
} = useTypingPresentation({
  lane,
  wordPhase,
  wordMode,
  articleMode,
  screenMode,
  enabledExamModes,
  words,
  sentences,
  index,
  examQueue,
  examCursor,
  accent,
  userInput,
  showResult,
  selfVisible,
  hintLevel,
  typingShowResult,
  committing,
  answered,
  correctCount,
  fullTranslation,
  showFullTranslation,
  isH5
})

function toast(title: string) {
  uni.showToast({ title, icon: 'none' })
}

function openArticleBooks() {
  openPage('/pages/primary/index')
}

async function loadSetup() {
  vocabStore.loadSettings()
  await vocabStore.loadBooks()
  await Promise.all([refreshSummary(), refreshArticles(), refreshHistory()])
}

function onBookChange() {
  void refreshSummary()
}

function persistExamModes(next: ExamMode[]) {
  enabledExamModes.value = EXAM_MODE_ORDER.filter((mode) => next.includes(mode))
  saveEnabledWordModes([...LEARN_MODE_ORDER, ...enabledExamModes.value] as PersistedWordMode[])
}

function modeChipClass(key: WordMode) {
  const classes = ['rail-tab']
  const examOn = key === 'recall' || key === 'dictation'
    ? enabledExamModes.value.includes(key)
    : true
  if (examOn) classes.push('is-on')
  else classes.push('is-off')
  if (wordMode.value === key) classes.push('is-current')
  return classes
}

/** 默写 / 听写可关。跟写、自测固定在学习阶段。检测中途开关会改后续题队列。 */
function onWordModeChip(key: WordMode) {
  if (lane.value !== 'words' || committing.value) return
  if (key !== 'recall' && key !== 'dictation') return
  const examKey = key as ExamMode
  const enabled = enabledExamModes.value.includes(examKey)

  if (!enabled) {
    persistExamModes([...enabledExamModes.value, examKey])
    if (wordPhase.value === 'exam' && stage.value === 'practice' && examQueue.value.length) {
      const done = examQueue.value.slice(0, examCursor.value + 1)
      const rest = examQueue.value.slice(examCursor.value + 1)
      const extra = shuffleInPlace(
        words.value.map((_, wordIndex) => ({ wordIndex, mode: examKey }))
      )
      // 仍保持先默写、后听写
      if (examKey === 'recall') {
        const restRecall = rest.filter((card) => card.mode === 'recall')
        const restDictation = rest.filter((card) => card.mode === 'dictation')
        examQueue.value = [...done, ...restRecall, ...extra, ...restDictation]
      } else {
        examQueue.value = [...done, ...rest, ...extra]
      }
      return
    }
    return
  }

  if (enabledExamModes.value.length <= 1 && wordPhase.value === 'exam') {
    toast('检测至少保留一种方式')
    return
  }

  const next = enabledExamModes.value.filter((mode) => mode !== examKey)
  persistExamModes(next)
  if (wordPhase.value !== 'exam' || stage.value !== 'practice') return
  const current = examQueue.value[examCursor.value]
  const done = examQueue.value.slice(0, examCursor.value)
  const rest = examQueue.value
    .slice(examCursor.value)
    .filter((card) => card.mode !== examKey)
  if (!rest.length) {
    examQueue.value = done
    void finishRound()
    return
  }
  examQueue.value = [...done, ...rest]
  if (current?.mode === examKey) {
    applyExamCard()
  }
}

function nextEnabledMode(from: WordMode = wordMode.value): WordMode | null {
  const chain = activeModeChain.value
  const i = chain.indexOf(from)
  if (i < 0) return chain[0] || null
  return chain[i + 1] || null
}

function currentLearnModes(): WordMode[] {
  const word = words.value[index.value]
  return word ? learnModesForWord(word) : []
}

function beginCurrentLearnCard(): boolean {
  const modes = currentLearnModes()
  if (!modes.length) return false
  wordMode.value = modes[0]
  prepareCard()
  return true
}

function advanceToNextLearnWord(): boolean {
  while (index.value + 1 < total.value) {
    index.value += 1
    const modes = currentLearnModes()
    if (!modes.length) continue
    wordMode.value = modes[0]
    prepareCard()
    return true
  }
  return false
}

function startLearnOrExam() {
  index.value = 0
  wordPhase.value = 'learn'
  if (beginCurrentLearnCard()) return
  if (advanceToNextLearnWord()) return
  startExamOrFinish()
}

function startExamOrFinish() {
  if (examModes.value.length) {
    startExam()
    return
  }
  void finishRound()
}

function applyExamCard() {
  const card = examQueue.value[examCursor.value]
  if (!card) {
    void finishRound()
    return
  }
  index.value = card.wordIndex
  wordMode.value = card.mode
  prepareCard()
}

function startExam() {
  if (!examModes.value.length) {
    void finishRound()
    return
  }
  wordPhase.value = 'exam'
  examQueue.value = buildExamQueue(words.value.length, examModes.value)
  examCursor.value = 0
  stage.value = 'practice'
  applyExamCard()
}

/** 单词：学习阶段一词跟写→自测；检测阶段题卡（词×模式）整组打乱。短文保持原逻辑。 */
function advanceAfterCard() {
  if (lane.value !== 'words') {
    if (index.value + 1 >= total.value) {
      void finishRound()
      return
    }
    index.value += 1
    prepareCard()
    return
  }

  if (screenMode.value) {
    if (index.value + 1 >= total.value) {
      void finishRound()
      return
    }
    index.value += 1
    prepareCard()
    return
  }

  if (wordPhase.value === 'exam') {
    if (examCursor.value + 1 < examQueue.value.length) {
      examCursor.value += 1
      applyExamCard()
      return
    }
    void finishRound()
    return
  }

  const nextMode = nextEnabledMode()
  if (nextMode) {
    wordMode.value = nextMode
    prepareCard()
    return
  }

  if (advanceToNextLearnWord()) return
  startExamOrFinish()
}

function switchArticleMode(key: ArticleMode) {
  if (lane.value !== 'article' || articleMode.value === key || committing.value) return
  articleMode.value = key
  if (stage.value === 'practice') prepareCard()
}

function articleLabel(item: ArticleRow) {
  return `${item.title} · ${item.sentenceCount} 句`
}

const REJECT_LABEL: Record<string, string> = {
  not_english: '不是可用的英文拼写',
  too_long: '超过长度限制',
  limit: '超过一次可导入的数量',
  save_failed: '没能写入词库'
}

function rejectionNote(items?: RejectedToken[]) {
  if (!items?.length) return ''
  return items.slice(0, 6).map(item => `${item.token}（${REJECT_LABEL[item.reason] || item.reason}）`).join('、')
}

function clearScreenReveal() {
  if (screenRevealTimer) {
    clearTimeout(screenRevealTimer)
    screenRevealTimer = null
  }
}

function resetRound() {
  clearScreenReveal()
  index.value = 0
  examQueue.value = []
  examCursor.value = 0
  userInput.value = ''
  showResult.value = false
  isCorrect.value = false
  clearedWrong.value = false
  hintLevel.value = 0
  answered.value = []
  correctCount.value = 0
  roundSaved.value = false
  roundStartedAt.value = Date.now()
  typedChars.value = 0
  correctChars.value = 0
  sentenceWrongWords.value = []
}

function armSelf() {
  if (selfTimer) clearTimeout(selfTimer)
  selfVisible.value = lane.value === 'words' && wordMode.value === 'self'
  if (selfVisible.value) {
    selfTimer = setTimeout(() => {
      selfVisible.value = false
    }, 850)
  }
}

async function focusInput() {
  inputArmed.value = false
  await Promise.resolve()
  inputArmed.value = true
}

function prepareCard() {
  clearScreenReveal()
  userInput.value = ''
  showResult.value = false
  isCorrect.value = false
  clearedWrong.value = false
  hintLevel.value = 0
  showFullTranslation.value = false
  typingShowResult.value = false
  typingShowFull.value = false
  committing.value = false
  cardKey.value += 1
  activeExampleIndex.value = -1
  armSelf()
  if (isH5) {
    unlockTypingAudio()
    void unlockTtsPlayback()
  }
  if (!isH5) void focusInput()
  // Default: auto-speak every new card (TypeWords wordSound). Dictation always speaks.
  // Screening is listened-first, so always play the word there.
  if (screenMode.value || autoSpeak.value || dictationMode.value) void replay()
}

function toScreenTypingWord(word: ScreeningQueueData['words'][number]): TypingWord {
  return {
    ...word,
    phonetic: word.phonetic || '',
    favorite: false,
    skipMastered: false,
    inWrongBook: false
  }
}

async function startWords() {
  busy.value = true
  try {
    const isScreen = source.value === 'screen'
    screenMode.value = isScreen
    vocabStore.resetSessionTokens()

    if (isScreen) {
      const result = await screeningAPI.queue(
        vocabStore.currentBookCode,
        'typing',
        groupSize.value
      )
      const data = result.data as ScreeningQueueData | undefined
      words.value = (data?.words || []).map(toScreenTypingWord)
      sentences.value = []
      fullTranslation.value = ''
      scopedToBook.value = false
      if (!words.value.length) {
        toast(data?.total ? '这一本书已经筛完了' : '暂无可筛选的词')
        return
      }
      lane.value = 'words'
      capturing.value = null
      resetRound()
      // 筛选只测不学：一次一词，看中文、听发音，写出英文。
      wordPhase.value = 'exam'
      wordMode.value = 'recall'
      examQueue.value = []
      stage.value = 'practice'
      prepareCard()
      return
    }

    wordPhase.value = 'learn'
    wordMode.value = 'follow'
    const result = await typingAPI.queue({
      bookCode: vocabStore.currentBookCode,
      // 快速筛选已在上面的分支返回；这里只剩智能推荐。
      source: 'smart',
      count: groupSize.value,
      mode: wordMode.value
    })
    const data = result.data as {
      words: TypingWord[]
      scopedToBook: boolean
      sessionToken?: string
      missing?: string[]
      rejected?: RejectedToken[]
    }
    words.value = data?.words || []
    sentences.value = []
    fullTranslation.value = ''
    scopedToBook.value = !!data?.scopedToBook
    if (data?.sessionToken) vocabStore.addSessionToken(data.sessionToken)
    if (!words.value.length) {
      const why = rejectionNote(data?.rejected)
      toast(why ? `没有可练的词：${why}` : '这一组没有可练的词')
      return
    }
    const why = rejectionNote(data?.rejected)
    if (why) toast(`有些内容不能使用：${why}`)
    lane.value = 'words'
    capturing.value = null
    resetRound()
    stage.value = 'practice'
    // 新词：跟写→自测；复习词：只自测；已掌握：直接检测。
    startLearnOrExam()
  } catch (error) {
    toast((error as Error).message || '没能开始')
  } finally {
    busy.value = false
  }
}

async function startArticle(id: string) {
  busy.value = true
  try {
    screenMode.value = false
    const result = await typingAPI.article(id)
    const data = result.data as { title?: string; sentences: SentenceItem[]; translation?: string }
    sentences.value = (data?.sentences || []).map(item => ({ ...item, title: item.title || data?.title || '' }))
    const paired = sentences.value.some(item => item.translation)
    fullTranslation.value = paired ? '' : (data?.translation || '')
    words.value = []
    scopedToBook.value = false
    activeArticleId.value = id
    if (!sentences.value.length) {
      toast('这篇短文没有英文句子')
      return
    }
    lane.value = 'article'
    capturing.value = null
    resetRound()
    stage.value = 'practice'
    prepareCard()
  } catch (error) {
    toast((error as Error).message || '没能打开短文')
  } finally {
    busy.value = false
  }
}

function highlightExampleParts(sentence: string) {
  const spelling = (currentWord.value?.word || '').trim()
  if (!spelling || !sentence) return [{ text: sentence, hit: false }]
  const parts: Array<{ text: string; hit: boolean }> = []
  const re = new RegExp(`\\b(${spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'gi')
  let last = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(sentence))) {
    if (match.index > last) parts.push({ text: sentence.slice(last, match.index), hit: false })
    parts.push({ text: match[0], hit: true })
    last = match.index + match[0].length
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), hit: false })
  return parts.length ? parts : [{ text: sentence, hit: false }]
}

async function playExample(text?: string, index = 0) {
  const list = exampleList.value
  const line = (text || list[index] || list[0] || '').trim()
  if (!line) {
    toast('这个词还没有例句')
    return
  }
  const token = cardKey.value
  activeExampleIndex.value = Math.max(0, list.indexOf(line))
  try {
    await unlockTtsPlayback()
    await speakSentence(line, accent.value)
  } catch {
    if (token === cardKey.value) toast('例句播放失败')
  } finally {
    if (token === cardKey.value) activeExampleIndex.value = -1
  }
}

async function replay() {
  // Snapshot at call time — index may advance while audio loads
  const text = expectedText.value
  const speakAccent = accent.value
  const speakLane = lane.value
  const token = cardKey.value
  // 播例句：仅跟写时自动接播；自测/默写/听写不播
  const chainExample =
    autoExample.value
    && speakLane === 'words'
    && wordMode.value === 'follow'
    && !!exampleList.value[0]
  if (!text) return
  if (!splitTextForTts(text).length) {
    toast('这一句没有可朗读的英文')
    return
  }
  try {
    if (speakLane === 'article') await speakPassage(text, speakAccent)
    else await speakText(text, 120, speakAccent)
    if (chainExample && token === cardKey.value) {
      await playExample(exampleList.value[0], 0)
    }
  } catch {
    // Superseded plays resolve quietly; only toast real failures still on this card
    if (token === cardKey.value) toast('播放失败')
  }
}

function bumpHint() {
  if (screenMode.value) return
  hintLevel.value = Math.min(2, hintLevel.value + 1)
  if (isH5 && hintLevel.value >= 2) typingShowFull.value = true
}

/** 返回 true 表示已安排延迟翻牌，调用方不要再立即推进。 */
async function commitTyped(typed: string, ok: boolean, typos = 0): Promise<boolean> {
  if (committing.value || stage.value !== 'practice' || !expectedText.value) return false
  committing.value = true
  isCorrect.value = ok
  if (!isH5) showResult.value = true
  // Count "one-shot correct" cards: any wrong key makes this card non-clean,
  // even if the learner backspaces and fixes it before finishing.
  if (ok && typos === 0) correctCount.value += 1
  typedChars.value += typed.length
  if (ok) correctChars.value += expectedText.value.length
  const word = currentWord.value
  answered.value.push({
    id: word?.id || `s${index.value}`,
    label: expectedText.value,
    ok,
    typos
  })
  if (!word) {
    const sentence = currentSentence.value
    if (sentence) {
      try {
        const result = await typingAPI.articleAnswer(sentence.articleKey, sentence.index, ok, true)
        const data = result.data as { wrongWords?: string[] }
        sentenceWrongWords.value = data?.wrongWords || []
      } catch {
        toast('这句没保存')
      }
    }
    committing.value = false
    return false
  }
  if (screenMode.value) {
    try {
      const result = await screeningAPI.answer({
        bookCode: vocabStore.currentBookCode,
        wordId: word.id,
        skill: 'typing',
        firstTryCorrect: ok && typos === 0,
        eventuallyCorrect: ok
      })
      const data = result.data as
        | { skipMastered: boolean; inWrongBook: boolean }
        | undefined
      if (data) {
        word.skipMastered = data.skipMastered
        word.inWrongBook = data.inWrongBook
      }
    } catch {
      toast('这题的筛选结果没保存')
    }
    if (!ok && isH5) {
      // 没对：先把正确拼写露出来停一下，再进入下一个词。保持 committing
      // 让这一题的其它操作在翻牌期间锁住，避免重复提交。
      typingShowResult.value = true
      clearScreenReveal()
      screenRevealTimer = setTimeout(() => {
        screenRevealTimer = null
        advanceAfterCard()
      }, 1500)
      return true
    }
    committing.value = false
    return false
  }
  const wasWrong = word.inWrongBook
  try {
    const result = await typingAPI.answer(word.id, ok, wordMode.value)
    const data = result.data as { favorite: boolean; skipMastered: boolean; inWrongBook: boolean }
    if (data) {
      word.favorite = data.favorite
      word.skipMastered = data.skipMastered
      word.inWrongBook = data.inWrongBook
      clearedWrong.value = ok && wasWrong && !data.inWrongBook
    }
  } catch {
    toast('这题的进度没保存')
  }
  committing.value = false
  return false
}

async function onTypingComplete(payload: {
  typed: string
  correct: boolean
  typos?: number
}) {
  const deferred = await commitTyped(
    payload.typed || expectedText.value,
    payload.correct,
    payload.typos ?? 0
  )
  if (!deferred) advanceAfterCard()
}

async function giveUpScreen() {
  if (!screenMode.value || stage.value !== 'practice' || committing.value || !expectedText.value) {
    return
  }
  if (isH5) {
    const typos = wordCoreRef.value?.getTypoCount?.() ?? 0
    const deferred = await commitTyped('', false, typos)
    if (!deferred) advanceAfterCard()
    return
  }
  // 非 H5 用输入框作答：交给结果面板和「下一题」按钮。
  await commitTyped(userInput.value, false)
}

function onTypingWrong() {
  // visual/audio handled inside TypingWordCore; keep for future analytics
}

async function toggleFavorite() {
  if (screenMode.value) return
  const word = currentWord.value
  if (!word) return
  const next = !word.favorite
  word.favorite = next
  try {
    await typingAPI.mark(word.id, { favorite: next })
  } catch {
    word.favorite = !next
    toast('收藏没保存')
  }
}

async function toggleMastered() {
  if (screenMode.value) return
  const word = currentWord.value
  if (!word) return
  const next = !word.skipMastered
  word.skipMastered = next
  try {
    await typingAPI.mark(word.id, { skipMastered: next })
    toast(next ? '之后的智能和随机会跳过它' : '已取消跳过')
  } catch {
    word.skipMastered = !next
    toast('没能保存')
  }
}

function guardAction() {
  const now = Date.now()
  if (now - lastAction < 250) return false
  lastAction = now
  return true
}

async function submit() {
  if (isH5) return
  if (stage.value !== 'practice' || showResult.value || !expectedText.value) return
  if (!guardAction()) return
  if (!userInput.value.trim()) {
    toast('先输入')
    return
  }
  const ok = answersMatch(expectedText.value, userInput.value, lane.value === 'words' ? 'word' : 'sentence')
  await commitTyped(userInput.value, ok)
  showResult.value = true
}

function onInputConfirm() {
  if (isH5) return
  void submit()
}

async function finishRound() {
  clearScreenReveal()
  if (roundSaved.value) {
    stage.value = 'done'
    return
  }
  roundSaved.value = true
  // 快速筛选只做摸底，不计入每日学习量、覆盖率或速度记录。
  if (screenMode.value) {
    stage.value = 'done'
    return
  }
  // 拼读 Review 词一天只落一次 FSRS：一组结束后按当天表现结算。
  if (lane.value === 'words') {
    try {
      await typingAPI.flushReviews()
    } catch {
      toast('这组复习安排没结算')
    }
  }
  // Daily progress / heatmap count unique words (or sentences), not every mode's
  // answer attempt. The visible score above still uses attempt counts.
  const uniqueAnswers = new Map<string, boolean>()
  for (const item of answered.value) {
    uniqueAnswers.set(item.id, (uniqueAnswers.get(item.id) || false) || item.ok)
  }
  const uniqueIds = [...uniqueAnswers.keys()]
  const uniqueCount = uniqueIds.length
  const uniqueCorrect = [...uniqueAnswers.values()].filter(Boolean).length
  const ids = lane.value === 'words' ? uniqueIds : []
  if (answered.value.length && roundStartedAt.value) {
    try {
      await typingAPI.session({
        date: localDate(),
        durationMs: Math.max(0, Date.now() - roundStartedAt.value),
        typedChars: typedChars.value,
        correctChars: correctChars.value,
        itemCount: uniqueCount,
        correctCount: uniqueCorrect,
        kind: lane.value === 'article' ? 'article' : 'words'
      })
    } catch {
      toast('这组速度没记上')
    }
  }
  try {
    if (scopedToBook.value && ids.length) {
      await vocabStore.completeSession(ids)
    } else if (lane.value === 'words' && uniqueCount) {
      await typingAPI.activity(uniqueCount)
    }
  } catch {
    toast('今日进度没记上')
  }
  stage.value = 'done'
}

function nextItem() {
  if (!showResult.value) return
  advanceAfterCard()
}

function finishEarly() {
  clearScreenReveal()
  if (!answered.value.length) {
    stage.value = 'setup'
    return
  }
  void finishRound()
}

function again() {
  if (lane.value === 'article' && activeArticleId.value) {
    void startArticle(activeArticleId.value)
    return
  }
  void startWords()
}

function backToSetup() {
  stage.value = 'setup'
  void refreshSummary()
  void refreshArticles()
  void refreshHistory()
}

const pendingArticleId = ref('')
const pendingAutoStart = ref(false)

onLoad((query) => {
  if (query?.lane === 'article') lane.value = 'article'
  if (query?.article) pendingArticleId.value = String(query.article)
  if (query?.autoStart === '1') pendingAutoStart.value = true
  // 拼读单词组走记忆曲线；文章练习不改 currentBook，并清掉会话书残留
  if (query?.lane !== 'article') {
    vocabStore.setSessionUnitId(undefined)
    vocabStore.setSessionBookCode(undefined)
  } else {
    // 文章短文练习：不写入会话词书/单元，避免影响认读/拼读
    vocabStore.setSessionUnitId(undefined)
    vocabStore.setSessionBookCode(undefined)
  }
})

onShow(async () => {
  if (!(await requireSubject('english', 'student'))) return
  if (ready.value) return
  ready.value = true
  await loadSetup()
  if (pendingAutoStart.value && pendingArticleId.value) {
    pendingAutoStart.value = false
    await startArticle(pendingArticleId.value)
  } else if (pendingArticleId.value) {
    lane.value = 'article'
  }
})

onUnmounted(() => {
  if (selfTimer) clearTimeout(selfTimer)
  clearScreenReveal()
})
</script>

<style scoped lang="scss" src="./typing.scss"></style>
