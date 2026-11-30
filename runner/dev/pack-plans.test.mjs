import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PACK_LIST, planFor, validatePlan } from '../../shared/pack.js'

const user = 'LEARN-653'
const lab = 'it2406_07_lab1'

test('all six packs have explicit read-only plans and honor task selection', () => {
  assert.equal(PACK_LIST.length, 6)
  for (const pack of PACK_LIST) {
    const plan = validatePlan(user, [2], pack.id)
    assert.equal(plan.readOnly, true)
    assert.equal(plan.entry, pack.entry || 'webgui')
    assert(plan.steps.every((s) => s.task === 2))
    if (pack.id !== lab) assert(plan.steps.every((s) => ['validate', 'fioriApp', 'txn', 'shot'].includes(s.op)))
    if (pack.id === 'it2406_06_pt1') assert.equal(plan.steps.length, 0)
    else assert(plan.steps.length > 0)
  }
})

test('Lab 1 automates only display transactions and retains intentional Assist handoffs', () => {
  const auto = planFor(user, [], lab, 'auto')
  const assist = planFor(user, [], lab, 'assist')
  assert.deepEqual(auto.steps.filter((s) => s.op === 'fioriApp').map((s) => s.txn), ['QS23', 'QS42'])
  assert(auto.steps.every((s) => ['fioriApp', 'fill', 'key', 'expectText', 'shot'].includes(s.op)))
  assert.deepEqual(validatePlan(user, [], lab).steps, auto.steps)
  assert.equal(auto.steps.filter((s) => s.op === 'shot').length, 2)
  assert.equal(assist.steps.filter((s) => s.op === 'manual').length, 2)
  assert(planFor(user, [], 'it2406_06_pt1', 'auto').steps.every((s) => s.op === 'manual' && s.optional))
})
