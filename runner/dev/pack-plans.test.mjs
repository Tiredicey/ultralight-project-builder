import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PACK_LIST, planFor, validatePlan, qmEntry } from '../../shared/pack.js'

const user = 'LEARN-653'
const lab = 'it2406_07_lab1'

test('all six packs have explicit read-only plans and honor task selection', () => {
  assert.equal(PACK_LIST.length, 6)
  for (const pack of PACK_LIST) {
    const selected = pack.id === 'it2406_07_pt1' ? 11 : 2
    const plan = validatePlan(user, [selected], pack.id)
    assert.equal(plan.readOnly, true)
    assert.equal(plan.entry, pack.entry || 'webgui')
    assert(plan.steps.every((s) => s.task === selected))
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

test('QM Lab 2 can resume from Task 8 without replaying earlier SAP postings', () => {
  const qm = 'it2406_07_lab2'
  const full = planFor(user, [], qm, 'assist')
  assert.deepEqual(full.tasks.map((t) => t.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.deepEqual(full.steps.filter((s) => s.op === 'shot').map((s) => s.task), [7, 8])
  const resume = planFor(user, [8, 9, 10], qm, 'assist')
  assert.deepEqual(resume.tasks.map((t) => t.id), [8, 9, 10])
  assert.deepEqual(resume.tasks[0].steps.map((s) => s.op), ['txn', 'manual', 'shot', 'manual'])
  assert.equal(resume.tasks[0].steps[1].values['Required Status'], 'Valuated')
  assert.equal(resume.tasks[1].steps[1].values['Code value-help plant'], '0001')
  assert.equal(resume.tasks[2].steps[1].values['Mov Type'], '101')
  assert(full.steps.filter((s) => s.op === 'manual').some((s) => s.values?.['Material search'] === 'ORWN1653*'))
  assert(validatePlan(user, [], qm).steps.filter((s) => s.op === 'shot').every((s) => s.name.startsWith('v-entry-')))
})

test('Part II matches Tasks 11–21 and captures the three required screens', () => {
  const id = 'it2406_07_pt1'
  const assist = planFor(user, [], id, 'assist')
  assert.deepEqual(assist.tasks.map(t => t.id), Array.from({length: 11}, (_, i) => 11 + i))
  assert.deepEqual(assist.steps.filter(s => s.op === 'shot').map(s => s.task), [17, 20, 21])
  assert.deepEqual(assist.tasks.at(-1).steps.map(s => s.op), ['txn', 'manual', 'shot', 'manual'])
  assert(validatePlan(user, [], id).steps.every(s => ['fioriApp', 'txn'].includes(s.op) || s.name?.startsWith('v-entry-')))
  assert.deepEqual(assist.tasks[0].steps.map(s => s.op), ['txn', 'qmTransferLookup', 'manual'])
  assert.equal(assist.tasks[0].steps[0].code, 'LB11')
  assert.equal(assist.data.reference, 'PO-653')
  const auto = planFor('LEARN-613', [], id, 'auto')
  assert.equal(auto.data.material, 'ORWN1613')
  assert.equal(auto.data.reference, 'PO-613')
  assert.deepEqual(auto.steps.filter(s => s.op === 'shot').map(s => s.task), [17, 20, 21])
})

test('required QM retry-only checkpoints cannot be acknowledged or skipped', async () => {
  const { Job } = await import('../src/index.mjs')
  for (const mode of ['assist', 'auto']) {
    const plan = planFor(user, [11], 'it2406_07_pt1', mode)
    const job = new Job({ sapUser: user, packId: 'it2406_07_pt1', mode }, plan)
    job.prompt = { required: true, retryOnly: true }
    let decision
    job.resolver = (value) => { decision = value }
    await job.onCommand({ type: 'continue' })
    await job.onCommand({ type: 'skip' })
    assert.equal(decision, undefined)
    await job.onCommand({ type: 'retry' })
    assert.equal(decision, 'retry')
  }
})

test('SAP field lookup uses exact labels and excludes value-help buttons', async () => {
  const { chromium } = await import('playwright')
  const { visibleSapInput } = await import('../src/sap.mjs')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent('<span id="plant-label">Plant</span><input aria-labelledby="plant-label"><button title="Plant">Value help</button><input title="Material Number"><input title="Plant" hidden>')
    await visibleSapInput(page, 'Plant').fill('SD00')
    await visibleSapInput(page, 'Material Number').fill('ORWN1613')
    assert.equal(await visibleSapInput(page, 'Plant').inputValue(), 'SD00')
    assert.equal(await visibleSapInput(page, 'Material Number').inputValue(), 'ORWN1613')
    await page.locator('body').evaluate(el => el.insertAdjacentHTML('beforeend', '<input title="Plant">'))
    assert.equal(await visibleSapInput(page, 'Plant').count(), 2)
    await assert.rejects(visibleSapInput(page, 'Plant').fill('WRONG'), /strict mode/)
  } finally { await browser.close() }
})

test('SAP canvas captures linked labels for fields without a title', async () => {
  const { chromium } = await import('playwright')
  const { captureDom } = await import('../src/sap.mjs')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent('<span id="planning">Planning</span><span id="group">Group</span><input id="planning-field" title=" " aria-labelledby="planning missing group" value="E3"><input id="material-field" title="Material Number" aria-labelledby="planning">')
    const fields = (await captureDom(page)).els.filter(el => el.k === 'input')
    assert.deepEqual(fields.map(({ id, t, v }) => [id, t, v]), [
      ['planning-field', 'Planning Group', 'E3'],
      ['material-field', 'Material Number', '']
    ])
  } finally { await browser.close() }
})


test('all 21 QM tasks map legacy and current plans to guarded WebGUI entry', () => {
  for (const [pack, codes] of [['it2406_07_lab2', 'BP MM01 QV51 QP01 ME21N MIGO QA03 QE51N QA11 MIGO'], ['it2406_07_pt1', 'LB11 LT12 VA01 VL01N VL02N LT03 LT12 VL02N VF01 VF02 F-28']]) {
    for (const mode of ['assist', 'auto']) {
      const plan = planFor(user, [], pack, mode)
      assert.equal(plan.entry, 'webgui')
      assert.deepEqual(plan.tasks.map(t => t.steps[0].code), codes.split(' '))
      for (const task of plan.tasks) {
        const step = task.steps[0]
        assert.equal(step.op, 'txn')
        assert.deepEqual(qmEntry(pack, { op: 'fioriApp', task: task.id }), { code: step.code, expectedTitle: step.expectedTitle })
        assert.equal(new RegExp(step.expectedTitle, 'i').test('SAP Fiori Launchpad'), false)
      }
    }
  }
})

test('QM acknowledgement rechecks visible errors without repeating posting instructions', async () => {
  const { chromium } = await import('playwright')
  const { Job } = await import('../src/index.mjs')
  const browser = await chromium.launch()
  try {
    for (const mode of ['assist', 'auto']) {
      const packId = 'it2406_07_lab2'
      const plan = planFor(user, [10], packId, mode)
      const job = new Job({ mode, sapUser: user, packId }, plan, browser)
      job.page = await browser.newPage()
      await job.page.setContent('<title>Goods Receipt</title><button>Review</button><div role="status">Posting error</div>')
      const prompts = []
      job.handoff = async (prompt) => {
        prompts.push({ ...prompt })
        if (prompts.length === 2) {
          assert.match(prompt.error, /Posting error/)
          assert.match(prompt.instruction, /Do not repeat/)
          assert.equal(prompt.values, undefined)
          await job.page.locator('[role=status]').evaluate(el => el.remove())
        }
        assert(prompts.length <= 2)
        return 'continue'
      }
      const result = await job.exec(plan.steps.find(s => s.op === 'manual'))
      assert.equal(prompts.length, 2)
      assert(!Object.values(prompts[0].values).includes('{poNumber}'))
      assert.match(prompts[0].instruction, /look up the verified Task 5/)
      assert.equal(result.manual, true)
      assert.match(result.note, /not independently verified/)
      await job.page.close()
    }
  } finally { await browser.close() }
})

test('QM references are selected by task and never taken from an unchanged message', async () => {
  const { qmSuccessReference } = await import('../src/index.mjs')
  const message = 'Success: Transfer order 0000004242 created'
  assert.deepEqual(qmSuccessReference(11, '', message), ['putawayTo', '0000004242'])
  assert.deepEqual(qmSuccessReference(16, '', message), ['pickingTo', '0000004242'])
  assert.equal(qmSuccessReference(16, message, message), null)
  assert.equal(qmSuccessReference(16, '', 'Transfer order 0000004242 confirmed'), null)
  assert.equal(qmSuccessReference(21, '', message), null)
})

test('QM evidence checks account material, both results, and exactly one Fiori clearing item', async () => {
  const { qmEvidenceIssue } = await import('../src/index.mjs')
  assert.match(qmEvidenceIssue('qm-lab2-t8-valuated', 'Record Inspection Results', 'ORWN1613 Valuated', 'ORWN1613'), /Both characteristics/)
  assert.match(qmEvidenceIssue('qm-lab2-t8-valuated', 'Record Inspection Results', 'ORWN1614 Valuated Valuated', 'ORWN1613'), /material/)
  assert.equal(qmEvidenceIssue('qm-lab2-t8-valuated', 'Record Inspection Results', 'ORWN1613 Valuated Valuated', 'ORWN1613'), null)
  const clearing = text => qmEvidenceIssue('qm-pt1-t21-payment-clearing', 'Post Customer Payment', text, 'ORWN1613')
  assert.match(clearing('Balance: -25,000.00 USD Items to Be Cleared (1)'), /zero/)
  assert.match(clearing('Balance: 0.00 USD Items to Be Cleared (0)'), /Exactly one/)
  assert.equal(clearing('Balance: 0.00 USD Items to Be Cleared (1)'), null)
})

test('Task 8 evidence requires the Task 7 lot in the inspection lot field when known', async () => {
  const { chromium } = await import('playwright')
  const { Job } = await import('../src/index.mjs')
  const browser = await chromium.launch()
  try {
    const packId = 'it2406_07_lab2'
    const plan = planFor(user, [8], packId, 'auto')
    const job = new Job({ mode: 'auto', sapUser: user, packId }, plan, browser)
    job.page = await browser.newPage()
    job.ctx.vars.lotNumber = '020000000600'
    const shot = plan.steps.find(s => s.task === 8 && s.op === 'shot')
    const screen = field => job.page.setContent(`<title>Record Results: Characteristic Overview</title>
      <button>Details</button><p>${plan.data.material} Valuated Valuated 020000000600</p>${field}`)
    await screen('<input aria-label="Insp. Lot" value="20000000596">')
    assert.match(await job.qmScreenIssue(shot), /Task 7 lot 020000000600/)
    await screen('<input aria-label="Inspection lot number" value="20000000600">')
    assert.equal(await job.qmScreenIssue(shot), null)
    await screen('<input aria-label="Material document" value="20000000600">')
    assert.match(await job.qmScreenIssue(shot), /Task 7 lot/)
    delete job.ctx.vars.lotNumber
    assert.equal(await job.qmScreenIssue(shot), null)
  } finally { await browser.close() }
})

test('Part II evidence rejects the wrong WebGUI view and closed pages cannot recover', async () => {
  const { chromium } = await import('playwright')
  const { Job } = await import('../src/index.mjs')
  const { recoverSession } = await import('../src/sap.mjs')
  const browser = await chromium.launch()
  try {
    const packId = 'it2406_07_pt1'
    const plan = planFor(user, [20, 21], packId, 'auto')
    const job = new Job({ mode: 'auto', sapUser: user, packId }, plan, browser)
    job.page = await browser.newPage()
    const payment = plan.steps.find(s => s.task === 21 && s.op === 'manual')
    assert(!JSON.stringify(payment.values).match(/25000|\{TODAY\}|\{MONTH\}/))
    assert.match(payment.instruction, /amount and currency from the exact open invoice/)
    let uploads = 0
    job.evidence = async () => { uploads++ }
    const shot = plan.steps.find(s => s.task === 20 && s.op === 'shot')
    await job.page.setContent('<title>Change Billing Documents</title><button>Continue</button>')
    assert.match((await job.exec(shot)).reason, /Wrong evidence screen/)
    assert.equal(uploads, 0)
    await job.page.setContent('<title>Document Flow</title><button>Details</button><p>To Be Posted</p>')
    assert.match((await job.exec(shot)).reason, /show Completed/)
    assert.equal(uploads, 0)
    await job.page.setContent('<title>Document Flow</title><button>Details</button><p>Billing Document Status: Completed</p>')
    assert.equal((await job.exec(shot)).ok, true)
    assert.equal(uploads, 1)
    await job.page.close()
    assert.equal((await recoverSession(job.page, {})).ok, false)
  } finally { await browser.close() }
})
