import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PACK_LIST, planFor, validatePlan } from '../../shared/pack.js'
import { loadEnv, localAccounts } from '../src/env.mjs'

const user = 'LEARN-653'
loadEnv(process.argv[2])
const password = localAccounts()[user]
if (!password) throw new Error(`No VM credential for ${user}`)
const cases = PACK_LIST.flatMap(({ id: packId }) => (
  ['it2406_06_pt1', 'it2406_07_lab1'].includes(packId) ? ['validate', 'auto'] : ['validate', 'observe']
).map((mode) => ({ sapUser: user, packId, mode, tasks: [] })))
const todo = cases.map((job, i) => ({ job: { ...job, id: i + 1 }, plan: job.mode === 'auto' ? planFor(user, [], job.packId, job.mode) : validatePlan(user, [], job.packId) }))
const finished = new Set()
const evidence = new Map()
const frames = new Map()
let runner, failed = false
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw || '{}')
  const id = Number(req.url.match(/\/jobs\/(\d+)/)?.[1])
  let reply = { watched: false, commands: [] }
  if (req.url.endsWith('/claim')) reply = todo.shift() || {}
  if (req.url.endsWith('/frame')) frames.set(id, (frames.get(id) || 0) + 1)
  if (req.url.endsWith('/evidence') && body.kind === 'screenshot') evidence.set(id, (evidence.get(id) || 0) + 1)
  for (const e of body.events || []) if (e.level === 'error') console.log(`  ${e.stepKey || 'runner'}: ${e.message.split(password).join('[redacted]')}`)
  if (req.url.endsWith('/state') && body.result && !finished.has(id)) {
    finished.add(id)
    const { packId, mode } = cases[id - 1]
    const shots = evidence.get(id) || 0
    const passed = body.status === 'done' && !body.result.failed && (packId !== 'it2406_07_lab1' || shots === 2)
    failed ||= !passed
    console.log(`${passed ? 'PASS' : 'FAIL'} ${packId} ${mode}: ${body.status}, ${body.result.failed} failed steps, ${shots} screenshots, ${frames.get(id) || 0} frames`)
  }
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(reply), () => {
    if (!req.url.endsWith('/claim') || finished.size !== cases.length) return
    process.exitCode = Number(failed)
    runner.kill()
    server.close()
  })
})
server.listen(0, '127.0.0.1', () => {
  runner = spawn(process.execPath, [fileURLToPath(new URL('../src/index.mjs', import.meta.url))], {
    env: { ...process.env, CONTROL_URL: `http://127.0.0.1:${server.address().port}`, RUNNER_TOKEN: 'local-test', SAP_ACCOUNTS: `${user}:${password}`, SAP_HOST_FALLBACK: process.env.SAP_HOST || 'm53p.ucc.cloud', ONLY_ACCOUNTS: user, MAX_JOBS: '1', HEADLESS: 'true', AUTO_UPDATE: 'false' },
    stdio: ['ignore', 'ignore', 'ignore']
  })
  runner.once('exit', () => {
    if (finished.size !== cases.length) {
      console.error(`BLOCKED: isolated runner stopped after ${finished.size}/${cases.length} runs`)
      process.exitCode = 1
    }
    server.close()
  })
})
