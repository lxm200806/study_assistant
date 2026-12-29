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
