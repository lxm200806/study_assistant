/** 只统计成功答题。Docker CPU 100% 表示一核，缺测时不估算。 */
export function studyThroughput(summary, server) {
  let answers = 0
  for (const path of ['POST /training/practice', 'POST /typing/answer']) {
    const entry = summary.endpoints[path]
    if (entry) answers += entry.n - entry.err
  }
  const answersPerSecond = answers / summary.seconds
  const containers = server?.containers ?? {}
  const apiNames = Object.keys(containers).filter(name => name.endsWith('zhiyu-api'))
  const apiName = apiNames.length === 1 ? apiNames[0] : ''
  const api = containers[apiName]?.cpu?.avg
  const db = containers[apiName.replace(/-api$/, '-db')]?.cpu?.avg
  const apiDbCpuMsPerAnswer = answers && Number.isFinite(api) && Number.isFinite(db)
    ? (api + db) * 10 / answersPerSecond
    : null
  return { answers, answersPerSecond, apiDbCpuMsPerAnswer }
}

/** 仅解析学习事务计数和固定进程指标，不将原始监控输出写入压测报告。 */
export function transactionDelta(before, after) {
  if (!before || !after) return null
  const parse = text => {
    const metrics = new Map()
    for (const line of text.split('\n')) {
      const hit = line.match(/^(study_tx_\w+\{operation="\w+"\}|study_fetch_daily_ms_\w+\{source="\w+",path="\w+"\}|process_start_time_seconds|process_cpu_seconds_total|study_score_queue_learners|node_event_loop_delay_p95_ms)\s+([\d.eE+-]+)\s*$/)
      if (hit) metrics.set(hit[1], Number(hit[2]))
    }
    return metrics
  }
  const a = parse(before)
  const b = parse(after)
  const start = a.get('process_start_time_seconds')
  if (!start || start !== b.get('process_start_time_seconds')) return null
  const operations = {}
  for (const key of b.keys()) {
    const op = key.match(/^study_tx_requests_total\{operation="(\w+)"\}$/)?.[1]
    if (!op) continue
    const delta = name => {
      const metric = `study_tx_${name}{operation="${op}"}`
      return (b.get(metric) ?? 0) - (a.get(metric) ?? 0)
    }
    const mean = part => {
      const n = delta(`${part}_ms_count`)
      return n ? delta(`${part}_ms_sum`) / n : null
    }
    operations[op] = {
      requests: delta('requests_total'), retries: delta('retries_total'), failed: delta('failed_total'),
      entered: delta('enter_ms_count'), admissionMs: mean('admission'), enterMs: mean('enter'), workMs: mean('work')
    }
  }
  const fetches = {}
  for (const [key, value] of b) {
    const hit = key.match(/^study_fetch_daily_ms_count(\{source="(\w+)",path="(\w+)"\})$/)
    if (!hit) continue
    const count = value - (a.get(key) ?? 0)
    const sum = `study_fetch_daily_ms_sum${hit[1]}`
    if (count) fetches[`${hit[2]}:${hit[3]}`] = { count, avgMs: ((b.get(sum) ?? 0) - (a.get(sum) ?? 0)) / count }
  }
  return {
    operations,
    fetches,
    apiCpuSeconds: b.get('process_cpu_seconds_total') - a.get('process_cpu_seconds_total'),
    queuedLearners: b.get('study_score_queue_learners'),
    eventLoopDelayP95Ms: b.has('node_event_loop_delay_p95_ms') ? b.get('node_event_loop_delay_p95_ms') : null
  }
}
