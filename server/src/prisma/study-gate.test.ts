import { expect, it } from 'vitest'
import { StudyGate } from './study-gate'

const tick = () => new Promise(resolve => setImmediate(resolve))

function track(gate: StudyGate) {
  const order: string[] = []
  const enter = (name: string, learner: string, exclusive = false) =>
    void gate.enter(learner, exclusive).then(() => order.push(name))
  return { order, enter }
}

it('serializes one learner without blocking others and caps total writes', async () => {
  const gate = new StudyGate(2)
  const { order, enter } = track(gate)
  enter('a1', 'a')
  enter('a2', 'a')
  enter('b1', 'b')
  enter('c1', 'c')
  await tick()
  expect(order).toEqual(['a1', 'b1'])
  expect(gate.waiting).toBe(2)
  gate.leave('a')
  await tick()
  expect(order).toEqual(['a1', 'b1', 'a2'])
  gate.leave('b')
  gate.leave('a')
  gate.leave('c')
  await tick()
  expect(order).toEqual(['a1', 'b1', 'a2', 'c1'])
  expect(gate.running).toBe(0)
})

it('lets a repeatedly conflicted retry run alone ahead of the queue', async () => {
  const gate = new StudyGate(2)
  const { order, enter } = track(gate)
  enter('a', 'a')
  enter('b', 'b')
  enter('c', 'c')
  enter('retry', 'r', true)
  gate.leave('a')
  await tick()
  expect(order).toEqual(['a', 'b'])
  gate.leave('b')
  enter('d', 'd')
  await tick()
  expect(order).toEqual(['a', 'b', 'retry'])
  gate.leave('r')
  await tick()
  expect(order).toEqual(['a', 'b', 'retry', 'c', 'd'])
})
