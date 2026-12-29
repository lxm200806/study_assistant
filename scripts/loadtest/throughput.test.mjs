import assert from 'node:assert/strict'
import test from 'node:test'
import { studyThroughput } from './throughput.mjs'

test('only successful answers count, CPU cost uses student API and DB in the same stage', () => {
  const summary = {
    seconds: 10,
    endpoints: {
      'POST /training/practice': { n: 17, err: 2 },
      'POST /typing/answer': { n: 5, err: 0 },
      'GET /typing/queue': { n: 100, err: 0 }
    }
  }
  const cpu = avg => ({ cpu: { avg } })
  const containers = { 'prod-zhiyu-api': cpu(125), 'prod-zhiyu-db': cpu(25), 'prod-zhiyu-admin-api': cpu(50) }
  assert.deepEqual(studyThroughput(summary, { containers }), {
    answers: 20, answersPerSecond: 2, apiDbCpuMsPerAnswer: 750
  })
  assert.equal(studyThroughput(summary, null).apiDbCpuMsPerAnswer, null)
  assert.equal(studyThroughput({ seconds: 1, endpoints: {} }, { containers }).apiDbCpuMsPerAnswer, null)
})
