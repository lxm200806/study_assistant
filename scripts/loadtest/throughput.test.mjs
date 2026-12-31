import assert from 'node:assert/strict'
import test from 'node:test'
import { studyThroughput, transactionDelta } from './throughput.mjs'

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

test('transaction counts and wait averages use stage deltas; separate logical calls and attempts', () => {
  const scrape = (n, start = 1234) => `
process_start_time_seconds ${start}
process_cpu_seconds_total ${n}
study_tx_requests_total{operation="practice"} ${2*n}
study_tx_retries_total{operation="practice"} ${n}
study_tx_failed_total{operation="practice"} ${n}
study_tx_enter_ms_count{operation="practice"} ${3*n}
study_tx_enter_ms_sum{operation="practice"} ${6*n}
study_tx_work_ms_count{operation="practice"} ${3*n}
study_tx_work_ms_sum{operation="practice"} ${12*n}
study_tx_admission_ms_count{operation="practice"} ${3*n}
study_tx_admission_ms_sum{operation="practice"} ${9*n}
study_fetch_daily_ms_count{source="session_lazy",path="read"} ${n}
study_fetch_daily_ms_sum{source="session_lazy",path="read"} ${5*n}
study_score_queue_learners 7
node_event_loop_delay_p95_ms ${n}`
  const before = scrape(10)
  const after = scrape(12) + '\nstudy_tx_requests_total{operation="typing_flush"} 2'
  const delta = transactionDelta(before, after)
  assert.deepEqual(delta.operations.practice, {
    requests: 4, retries: 2, failed: 2, entered: 6, admissionMs: 3, enterMs: 2, workMs: 4
  })
  assert.equal(delta.operations.typing_flush.requests, 2)
  assert.deepEqual(delta.fetches['session_lazy:read'], { count: 2, avgMs: 5 })
  assert.equal(delta.apiCpuSeconds, 2)
  assert.equal(delta.queuedLearners, 7)
  assert.equal(delta.eventLoopDelayP95Ms, 12)
  assert.equal(transactionDelta(before, scrape(12, 5678)), null)
  assert.equal(transactionDelta(before, ''), null)
})
