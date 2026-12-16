import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { VIEW, webgui, fioriUrl, settle, isLoginPage, visibleSapInput, captureDom, statusbar, popupText, login, gotoTxn, openFioriApp, captureVar, findByLabel, typeInto, clickButton, clickTab, selectNode, grids, resolveColumns, writeCell, readCell, clickMenu, handlePopups, clickTitle, selectTreeObject, expandProjectTree, treeRows, openProjectFromWorklist, clearOwnLocks, waitPopup, popupInput, recoverSession, projectBuilderWelcome, openProject } from './sap.mjs'
import { RECIPES, saveProject } from './recipes.mjs'
import { Checker } from './checks.mjs'
import { loadEnv, localAccounts } from './env.mjs'
import { VERSION } from './version.mjs'
import { qmEntry } from '../../shared/pack.js'
import { hostname, cpus, totalmem } from 'node:os'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const escRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const toRe = (v) => (v instanceof RegExp ? v : new RegExp(String(v), 'i'))
const reviveArgs = (a = {}) => ({ ...a, flags: a.flags ? a.flags.map(toRe) : a.flags, checks: a.checks ? a.checks.map(toRe) : a.checks })

loadEnv()

const CONTROL = (process.env.CONTROL_URL || '').replace(/\/$/, '')
const TOKEN = process.env.RUNNER_TOKEN || ''
const SAP_HOST = process.env.SAP_HOST || 'm53p.ucc.cloud'
const SAP_HOST_FALLBACK = process.env.SAP_HOST_FALLBACK || 'm42p.ucc.cloud'
const SAP_CLIENT = process.env.SAP_CLIENT || '236'
const HEADLESS = process.env.HEADLESS !== 'false'
const LOCAL = localAccounts()
const FIT_JOBS = Math.max(1, Math.floor((totalmem() / 1048576 - 500) / 450))
const MAX_JOBS = Math.max(1, Math.min(8, /^\d+$/.test(process.env.MAX_JOBS || '') ? Number(process.env.MAX_JOBS) : FIT_JOBS))
const ONLY = (process.env.ONLY_ACCOUNTS || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => process.stdout.write(`[${new Date().toISOString().slice(11, 19)}] ${a.join(' ')}\n`)

const QUOTA = { until: 0, warned: 0 }
const quotaActive = () => QUOTA.until > Date.now()
const QUOTA_RE = /exceeded D1's free tier daily row (write|read) limit|D1_(WRITE|READ)_LIMIT/i
const nextUtcMidnight = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) }
const noteQuota = (retryAt) => {
  QUOTA.until = Math.max(QUOTA.until, Number(retryAt) || nextUtcMidnight())
  if (Date.now() - QUOTA.warned > 10 * 60 * 1000) { QUOTA.warned = Date.now(); log(`NOTE Cloudflare D1 free daily write limit reached. Reporting slows down until ${new Date(QUOTA.until).toISOString()}; SAP work continues and log lines are kept here until writes reopen`) }
}

async function call(path, body) {
  const res = await fetch(`${CONTROL}/api/runner${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, 'x-runner-version': VERSION }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const quota = /D1_(WRITE|READ)_LIMIT/.test(data.code || '') || QUOTA_RE.test(data.error || '')
    if (quota) noteQuota(data.retryAt)
    const e = new Error(data.error || `HTTP ${res.status}`); e.quota = quota; e.status = res.status
    throw e
  }
  if (data.quota?.retryAt) noteQuota(data.quota.retryAt)
  else if (data.stored === true && quotaActive()) { QUOTA.until = 0; log('NOTE D1 writes accepted again, normal reporting resumed') }
  return data
}

const ERR_RE = /(does not exist|not allowed|not authorized|keine Berechtigung|invalid|ungültig|is locked|gesperrt|error|fehler|not possible|cannot be|must be)/i
const isErr = async (page) => page.evaluate(() => !!document.querySelector('[class*="MessageBar"][class*="rror"], [class*="sbar"] [class*="rror"], [class*="Msg"][class*="rror"] , [title="Error"], [aria-label="Error"]')).catch(() => false)

const qmEvidenceTitles = {
  'qm-lab2-t7-lot': /^(?:Inspection Lot|Display Inspection Lot\b.*)$/i,
  'qm-lab2-t8-valuated': /^(?:Record Inspection Results|Record Results: Characteristic Overview|Results Recording\b.*)$/i,
  'qm-pt1-t17-confirmation': /^Confirm Transfer Order: Overview of Transfer Order Items$/i,
  'qm-pt1-t20-billing-posted': /^(?:Document Flow|Manage Billing Documents)$/i,
  'qm-pt1-t21-payment-clearing': /^(?:Post Customer Payment|Post Incoming Payments:?\s+Process open items)$/i
}

export function qmEvidenceIssue(name, title, text, material) {
  const expected = qmEvidenceTitles[name]
  if (!expected) return null
  if (!expected.test(title.trim())) return 'Wrong evidence screen. Reopen the required SAP view before capture.'
  if (['qm-lab2-t7-lot', 'qm-lab2-t8-valuated', 'qm-pt1-t17-confirmation'].includes(name) &&
      !new RegExp(`\\b${escRe(material)}\\b`, 'i').test(text)) return `The evidence screen does not show the account's material ${material}.`
  if (name === 'qm-lab2-t8-valuated' && (text.match(/\bValuated\b/gi) || []).length < 2) return 'Both characteristics must visibly show Valuated before capture.'
  if (name === 'qm-pt1-t20-billing-posted' && !/\bCompleted\b/i.test(text)) return 'SAP does not visibly show Completed. Verify the posted invoice before capture.'
  if (name === 'qm-pt1-t21-payment-clearing') {
    if (!/\b(?:Balance|Not assigned)\s*:?\s*(?:[A-Z]{3}\s*)?0[.,]00(?![\d.,])/i.test(text)) return 'A zero clearing balance is not visible. Do not post until the exact open item is matched.'
    if (/^Post Customer Payment$/i.test(title.trim()) && !/Items to Be Cleared\s*\(1\)/i.test(text)) return 'Exactly one open item must be visibly selected for clearing.'
  }
  return null
}
const qmReferences = {
  poNumber: 'Task 5 stock transport order', lotNumber: 'Task 7 inspection lot', bpNumber: 'Task 1 business partner',
  putawayTo: 'Task 11 putaway transfer order', salesOrder: 'Task 13 sales order', outboundDelivery: 'Task 14 outbound delivery',
  pickingTo: 'Task 16 picking transfer order', invoice: 'Task 19 invoice'
}
const qmSuccessPatterns = {
  5: ['poNumber', /(?:Stock Transp\. Order|Stock Transport Order) created under the number (\d{10})\b/i],
  11: ['putawayTo', /Transfer order (\d{4,10}) created\b/i],
  13: ['salesOrder', /Standard Order (\d{1,10}) has been saved\b/i],
  14: ['outboundDelivery', /Outbound Delivery (\d{8,10}) has been saved\b/i],
  16: ['pickingTo', /Transfer order (\d{4,10}) created\b/i],
  19: ['invoice', /(?:Billing document|Invoice) (\d{8,10}) (?:has been )?saved\b/i]
}
export function qmSuccessReference(task, before, after) {
  if (!after || after === before || !qmSuccessPatterns[task]) return null
  const [key, pattern] = qmSuccessPatterns[task]
  const value = after.match(pattern)?.[1]
  return value ? [key, value] : null
}
const sessionLost = /timed out|session.*(expired|ended)/i
const shellTitle = /^(?:SAP(?: Easy Access)?|Home|Logon|SAP Fiori Launchpad)$/i
const browserLostReason = 'SAP browser page closed. Verify the pending document and posting history in SAP before starting a new run. Do not repeat a Save or Post with an unknown outcome.'

const EVENT_CAP = 600
const RETRYABLE = /Read-back differs|missing after Enter|already exists$|No free row for|Create button not found|Create > Project menu item not found|Project definition fields not found|Tree object .* not found|Clicked tree row but header|not open, title|Internal processing grid not found|Button .* not found|Fiori app .* not found|did not show its expected screen|WebGUI screen not found|not in DOM|Target (page|closed)|Execution context was destroyed|Timeout \d+ms/i

export class Job {
  constructor(job, plan, browser) {
    this.job = job; this.plan = plan; this.browser = browser
    this.readOnly = ['observe', 'validate'].includes(job.mode)
    this.qmWorkflow = ['it2406_07_lab2', 'it2406_07_pt1'].includes(job.packId)
    this.unattended = this.readOnly || (job.mode === 'auto' && job.packId === 'it2406_07_lab1')
    this.steps = plan.steps; this.idx = 0; this.status = 'running'; this.prompt = null
    this.events = []; this.paused = false
    this.stepOnce = false; this.aborted = false; this.seq = 0; this.lastHash = ''; this.lastFrameAt = 0; this.activeAt = Date.now(); this.target = null
    this.ctx = { host: SAP_HOST, fallbackHost: this.qmWorkflow ? '' : SAP_HOST_FALLBACK, client: SAP_CLIENT, user: job.sapUser, password: job.password || LOCAL[job.sapUser] || '', entry: this.qmWorkflow ? 'webgui' : plan.entry || 'webgui', vars: {} }
    this.results = { ok: 0, failed: 0, manual: 0, skipped: 0 }
    this.autoTries = {}
    this.seen = new Set(); this.ack = []; this.watched = true
    this.rctx = { page: null, vars: {}, dirty: false, sap: { host: SAP_HOST, client: SAP_CLIENT } }
  }

  ev(level, message, stepKey, data) {
    this.events.push({ level, message, stepKey, data })
    if (this.events.length > EVENT_CAP) { const i = this.events.findIndex((e) => e.level === 'info' || e.level === 'dom'); this.events.splice(i >= 0 ? i : 0, 1) }
    log(level.toUpperCase(), stepKey || '', message)
  }

  async start() {
    this.context = await this.browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, locale: 'en-US', ignoreHTTPSErrors: false })
    this.page = await this.context.newPage()
    this.page.on('dialog', (d) => (this.readOnly || this.qmWorkflow || this.job.packId === 'it2406_07_lab1' ? d.dismiss() : d.accept()).catch(() => {}))
    this.page.on('close', () => { if (this.alive && this.qmWorkflow) this.decide('browser_lost') })
    this.rctx.page = this.page
    this.alive = true
    this.syncLoop = this.loopSync()
    this.frameLoop = this.loopFrames()
    try {
      await this.flush('running')
      if (this.readOnly && !this.plan.readOnly) throw new Error('Read-only plan unavailable; update the control site before running this job')
      if (this.job.packId === 'it2406_06_pt1') {
        this.ev('info', 'Document review only; no SAP connection', 'login')
      } else if (!this.ctx.password) {
        if (this.unattended) throw new Error(`No runner password for ${this.ctx.user}`)
        const entryUrl = this.ctx.entry === 'flp' ? fioriUrl(this.ctx.host, this.ctx.client) : webgui(this.ctx.host, this.ctx.client)
        await this.page.goto(entryUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await settle(this.page, 1000)
        await this.handoff({ title: 'SAP password needed', instruction: `No password for ${this.ctx.user}. Log in on the canvas yourself, then press Done.` }, 'login')
      } else {
        const r = await login(this.page, this.ctx)
        if (!r.ok && this.unattended) throw new Error(r.reason)
        if (!r.ok && r.needsHuman) await this.handoff({ title: 'SAP needs you at login', instruction: r.reason }, 'login')
        else if (!r.ok) { this.ev('error', r.reason, 'login'); await this.handoff({ title: 'Login failed', instruction: `${r.reason}. Log in on the canvas or abort.`, error: r.reason }, 'login') }
        else this.ev('ok', `Logged in as ${this.ctx.user} on ${this.ctx.host} client ${SAP_CLIENT} (${this.ctx.entry})`, 'login', { statusbar: await statusbar(this.page) })
      }
      this.secret = this.ctx.password
      this.ctx.password = ''
      while (this.idx < this.steps.length && !this.aborted) {
        await this.gate()
        if (this.aborted) break
        if (this.qmWorkflow && this.page.isClosed()) throw new Error(browserLostReason)
        let s = this.steps[this.idx]
        if (this.waited) {
          this.waited = false
          const rc = await recoverSession(this.page, { ...this.ctx, password: this.secret }).catch((e) => ({ ok: false, reason: e.message, notes: [] }))
          if (this.qmWorkflow && (!rc.ok || (rc.notes.length && !['txn', 'fioriApp'].includes(s.op)))) {
            const capture = s.op === 'shot'
            const d = await this.handoff({ title: 'Restore the SAP checkpoint', manual: true, required: true,
              instruction: capture ? `Log in if needed and reopen the exact screen for “${s.caption}”. Confirm only while that evidence is visible. Do not repeat any posting to recreate a screenshot.` : 'Log in if needed and check the exact SAP document or its history. Reopen the screen required by the current step before continuing. Do not repeat a Save or Post with an unknown outcome.',
              error: rc.reason || rc.notes.join('. ') }, s.key)
            if (d === 'abort') break
            await settle(this.page, 700)
            continue
          }
          if (!rc.ok) throw new Error(rc.reason)
          const back = this.reopenFor(s)
          const proj = back != null ? this.steps[back].project : null
          const moved = proj && !(await this.page.title().catch(() => '')).includes(proj)
          if (rc.notes.length) this.ev('warn', rc.notes.join('. '), s.key)
          if ((rc.notes.length || moved) && back != null && back < this.idx) {
            this.ev('info', `Screen changed while paused; reopening ${proj} from step ${this.steps[back].key} before continuing`, s.key)
            this.results.ok = Math.max(0, this.results.ok - (this.idx - back)); this.idx = back; s = this.steps[back]
          } else if (rc.notes.length && this.screen && !['txn', 'fioriApp'].includes(s.op)) {
            const reopened = await this.exec(this.screen)
            if (!reopened.ok) throw new Error(reopened.reason)
          }
        }
        const out = await this.exec(s).catch((e) => ({ ok: false, reason: e.message }))
        if (this.aborted) break
        if (this.qmWorkflow && this.page.isClosed()) throw new Error(browserLostReason)
        if (out.redo) continue
        if (this.qmWorkflow && (s.op === 'qmTransferLookup' || (s.op === 'shot' && !this.readOnly)) && !out.ok) {
          const lookup = s.op === 'qmTransferLookup'
          this.ev('warn', out.reason, s.key)
          const d = await this.handoff({ title: lookup ? 'Check the warehouse prerequisite' : 'Required screenshot not saved', required: true, retryOnly: true,
            instruction: lookup ? 'Check the original goods receipt and warehouse document history. If the receipt is missing, finish Task 10 first. If putaway already exists, do not recreate it; restart from the next verified task. Retry lookup when the receipt is ready.' : `Keep or restore the exact screen for “${s.caption}”, then retry capture. Do not post while required evidence is still pending.`, error: out.reason }, s.key)
          if (d === 'abort') break
          if (lookup) {
            const entry = this.steps[this.idx - 1]
            if (entry?.code !== 'LB11' || entry.task !== s.task) throw new Error('Expected LB11 before the warehouse lookup')
            this.results.ok = Math.max(0, this.results.ok - 1)
            this.idx--
          }
          continue
        }
        if (out.blocked) {
          this.results.failed++
          this.ev('error', out.reason, s.key)
          break
        }
        if (out.ok) {
          if (out.manual) this.results.manual++; else this.results.ok++
          this.ev(out.warn ? 'warn' : 'ok', out.note || s.label || s.op, s.key, { statusbar: out.statusbar, readback: out.readback }); this.idx++
          if (out.skipTask) { let n = 0; while (this.idx < this.steps.length && this.steps[this.idx].task === s.task) { this.idx++; n++ } this.results.skipped += n; this.ev('info', `Task ${s.task}: already done in SAP, ${n} remaining step(s) skipped (no duplicate posting, no new screenshot)`, s.key) }
        }
        else if (out.skipped) { this.results.skipped++; this.ev('warn', `Skipped: ${out.reason || s.label}`, s.key); this.idx++ }
        else if (out.soft) { this.results.failed++; this.ev('error', out.reason, s.key); this.idx++ }
        else {
          const tries = (this.autoTries[s.key] || 0)
          const retryEntry = ['txn', 'fioriApp'].includes(s.op)
          if (tries < 3 && (!this.qmWorkflow || retryEntry)) {
            if (this.qmWorkflow) await sleep(1500 * (tries + 1))
            const rc = await recoverSession(this.page, { ...this.ctx, password: this.secret }).catch(() => ({ ok: false, notes: [] }))
            const again = rc.notes.length > 0 || tries === 0 || RETRYABLE.test(out.reason || '')
            if (again && rc.ok !== false) {
              this.autoTries[s.key] = tries + 1
              this.ev('warn', `${out.reason || 'Step failed'}. ${rc.notes.join('. ') || `Reopening and retrying automatically (${tries + 1} of 3)`}`, s.key)
              const back = this.reopenFor(s)
              if (back != null) { this.results.ok = Math.max(0, this.results.ok - (this.idx - back)); this.idx = back }
              else if (rc.notes.length && this.screen && !['txn', 'fioriApp'].includes(s.op)) {
                const reopen = await this.exec(this.screen)
                if (!reopen.ok) throw new Error(reopen.reason)
              }
              continue
            }
          }
          this.ev('error', out.reason || 'Step failed', s.key, { statusbar: await statusbar(this.page), popup: await popupText(this.page) })
          if (this.unattended) {
            this.results.failed++
            this.idx++
            while (this.idx < this.steps.length && this.steps[this.idx].task === s.task) { this.idx++; this.results.skipped++ }
            continue
          }
          const d = await this.handoff({ title: `Step ${s.key} needs you`, required: this.qmWorkflow, retryOnly: this.qmWorkflow && retryEntry, instruction: this.qmWorkflow && retryEntry ? `${s.label}. Restore SAP access if needed and retry opening this transaction. The runner will not advance on an unverified entry screen.` : this.qmWorkflow && !retryEntry ? `${s.label || s.caption}. Check the exact SAP document before continuing. Do not repost an action with an unknown outcome.` : `${s.label}. Automation could not finish this. Fix it on the canvas and press Done, or retry.`, error: out.reason, values: s.values || valuesOf(s, this.ctx.vars) }, s.key)
          if (d === 'retry') continue
          if (d === 'skip') { this.results.skipped++; this.idx++; continue }
          this.results.manual++; this.ev('warn', 'Marked done by operator, not verified by automation', s.key, { statusbar: await statusbar(this.page) }); this.idx++
        }
        if (this.stepOnce) { this.paused = true; this.stepOnce = false }
      }
      const ev = this.steps.filter((x) => x.evidenceOnly).length
      const passed = Math.max(0, this.results.ok - this.steps.slice(0, this.idx).filter((x) => x.evidenceOnly).length)
      const summary = this.plan.validate ? `${passed} of ${this.steps.length - ev} checkable tasks pass in SAP${this.results.failed ? `, ${this.results.failed} not complete` : ''}${ev ? `; ${ev} screenshot task(s) to check by eye` : ''}` : `${this.results.ok} verified, ${this.results.manual} by operator, ${this.results.skipped} skipped${this.results.failed ? `, ${this.results.failed} failed` : ''}`
      await this.flush(this.aborted ? 'aborted' : this.results.failed && !this.plan.validate ? 'failed' : 'done', { result: { ...this.results, summary } })
      this.ev('info', `Finished: ${summary}`)
    } catch (e) {
      this.ev('error', `Runner crashed: ${e.message}`)
      await this.flush('failed', { result: { ...this.results, summary: e.message } }).catch(() => {})
    } finally {
      this.alive = false
      await sleep(1200)
      await this.pushFrame(true).catch(() => {})
      const end = this.aborted ? 'aborted' : this.status === 'failed' ? 'failed' : 'done'
      for (let i = 0; i < 4; i++) { const ok = await this.flush(end).catch(() => false); if (ok && !this.events.length) break; await sleep(quotaActive() ? 15000 : 2000) }
      if (this.events.length) log(`NOTE ${this.events.length} log line(s) for job #${this.job.id} could not be stored on the site (D1 limit); they are in this journal`)
      await this.context.close().catch(() => {})
    }
  }

  async flush(status, extra = {}) {
    if (status) this.status = status
    if (extra.result) this.finalResult = extra.result
    while (this.flushing) await this.flushing.catch(() => {})
    this.flushing = this.flushNow({ ...extra, ...(this.finalResult ? { result: this.finalResult } : {}) })
    try { return await this.flushing } finally { this.flushing = null }
  }

  async flushNow(extra) {
    const events = this.events.splice(0, 50)
    const ack = this.ack.splice(0)
    const back = () => { this.events.unshift(...events); this.ack.unshift(...ack) }
    const r = await call(`/jobs/${this.job.id}/state`, { status: this.status, stepIdx: this.idx, prompt: this.prompt, events, ack, ...extra }).catch((e) => { back(); if (!e.quota) log('WARN sync', e.message); return { commands: [], failed: true } })
    if (r.stored === false) back()
    if (typeof r.watched === 'boolean') this.watched = r.watched
    for (const c of r.commands || []) {
      if (!this.ack.includes(c.id)) this.ack.push(c.id)
      if (this.seen.has(c.id)) continue
      this.seen.add(c.id)
      await this.onCommand(c)
    }
    return !r.failed && r.stored !== false
  }

  async loopSync() {
    while (this.alive) {
      await this.flush().catch(() => {})
      const busy = this.prompt || this.paused || Date.now() - this.activeAt < 15000
      await sleep(quotaActive() ? (busy ? 2500 : 6000) : busy ? 700 : this.watched ? 1000 : 2500)
    }
  }

  async loopFrames() {
    while (this.alive) {
      const fast = Date.now() - this.activeAt < 8000
      if (this.watched || fast) await this.pushFrame().catch(() => {})
      await sleep(!this.watched && !fast ? 4000 : quotaActive() ? 3000 : fast ? 450 : 1500)
    }
  }

  async pushFrame(force = false) {
    if (!this.page || this.page.isClosed()) return
    const buf = await this.snap(55).catch(() => null)
    if (!buf) return
    const hash = createHash('sha1').update(buf).digest('hex')
    if (!force && hash === this.lastHash && Date.now() - this.lastFrameAt < 10000) return
    this.lastHash = hash; this.lastFrameAt = Date.now()
    const dom = await captureDom(this.page, this.target).catch(() => null)
    const r = await call(`/jobs/${this.job.id}/frame`, { seq: ++this.seq, final: force || undefined, width: VIEW.width, height: VIEW.height, image: buf.toString('base64'), dom, url: this.page.url(), title: await this.page.title().catch(() => ''), statusbar: await statusbar(this.page) }).catch((e) => { this.lastHash = ''; throw e })
    if (typeof r?.watched === 'boolean') this.watched = r.watched
    if (r?.stored === false) this.lastHash = ''
  }

  async onCommand(c) {
    const p = this.page
    this.activeAt = Date.now()
    const input = ['click', 'dblclick', 'type', 'key', 'scroll', 'goto', 'fill'].includes(c.type)
    if (input && ['observe', 'validate'].includes(this.job.mode)) return
    if (input && !this.prompt && !this.paused) { this.paused = true; this.ev('info', 'Operator took control, automation paused') }
    try {
      if (c.type === 'click') await p.mouse.click(c.x, c.y)
      else if (c.type === 'dblclick') await p.mouse.dblclick(c.x, c.y)
      else if (c.type === 'type') await p.keyboard.type(String(c.text || ''), { delay: 15 })
      else if (c.type === 'key') await p.keyboard.press(String(c.key))
      else if (c.type === 'scroll') { await p.mouse.move(c.x, c.y); await p.mouse.wheel(0, Number(c.dy) || 300) }
      else if (c.type === 'goto' && c.txn) await gotoTxn(p, this.ctx, String(c.txn))
      else if (c.type === 'pause') { this.paused = true; this.ev('info', 'Paused by operator') }
      else if (c.type === 'resume') { this.paused = false; this.ev('info', 'Resumed') }
      else if (c.type === 'step') { this.paused = false; this.stepOnce = true }
      else if (c.type === 'abort') { this.aborted = true; this.decide('abort'); this.ev('warn', 'Aborted by operator') }
      else if (['continue', 'retry', 'skip'].includes(c.type)) { if (this.prompt) { if (!(c.type === 'retry' && this.prompt.manual) && !(c.type === 'skip' && this.prompt.required) && !(c.type === 'continue' && this.prompt.retryOnly)) this.decide(c.type) } else if (c.type === 'skip' && this.qmWorkflow) return; else if (c.type === 'skip') { this.idx = Math.min(this.idx + 1, this.steps.length); this.ev('warn', 'Step skipped by operator') } else this.paused = false }
      else if (c.type === 'capture') await this.evidence(`manual-${Date.now()}`, 'Manual capture from the canvas', null)
    } catch (e) { this.ev('warn', `Command ${c.type} failed: ${e.message}`) }
  }

  reopenFor(s) {
    for (let i = this.idx - 1; i >= 0 && this.steps[i].task === s.task; i--) if (this.steps[i].op === 'openProject') return i
    return null
  }

  decide(d) { const r = this.resolver; this.resolver = null; this.prompt = null; if (r) r(d) }

  async handoff(prompt, stepKey) {
    this.prompt = { ...prompt, stepKey }
    const decision = new Promise((r) => { this.resolver = r })
    this.ev('warn', `Waiting for operator: ${prompt.title}`, stepKey)
    await this.flush('waiting')
    const d = await decision
    this.paused = false
    this.waited = stepKey !== 'login' && !!this.screen
    await this.flush('running')
    return d
  }

  async gate() {
    if (!this.paused) return
    await this.flush('paused')
    while (this.paused && !this.aborted) await sleep(300)
    this.waited = true
    if (!this.aborted) await this.flush('running')
  }

  async snap(quality = 82) {
    const fast = this.rctx.vars.fastShot
    const buf = await this.page.screenshot({ type: 'jpeg', quality, timeout: fast ? 8000 : 30000, animations: 'disabled' }).catch(() => null)
    if (buf) return buf
    const cdp = await this.page.context().newCDPSession(this.page)
    const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality }).finally(() => cdp.detach().catch(() => {}))
    return Buffer.from(r.data, 'base64')
  }

  async evidence(name, caption, task) {
    const buf = await this.snap(82)
    const stored = await call(`/jobs/${this.job.id}/evidence`, { name, caption, task, kind: 'screenshot', mime: 'image/jpeg', body: buf.toString('base64') })
    if (!stored.id) throw new Error('Control site did not confirm that the screenshot was stored')
    try { await this.evidenceDom(name, task) } catch (e) { this.ev('warn', `Screenshot stored; diagnostic DOM was not saved: ${e.message}`) }
    this.ev('ok', `Evidence captured: ${caption}`, null)
  }

  async evidenceDom(name, task) {
    const dom = await captureDom(this.page)
    const sb = await statusbar(this.page)
    await call(`/jobs/${this.job.id}/evidence`, { name: `${name}-dom`, caption: `DOM capture: ${dom.els.length} elements, status "${sb}"`, task, kind: 'dom', mime: 'application/json', body: JSON.stringify({ url: this.page.url(), title: dom.title, statusbar: sb, elements: dom.els, grids: await grids(this.page).then((g) => g.slice(0, 3).map(({ id, rows, cols, colHdr, cells }) => ({ id, rows, cols, colHdr, cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, v.v])) }))).catch(() => []) }) })
  }

  async verify(note, extra = {}) {
    const sb = await statusbar(this.page)
    if (await isErr(this.page) || (sb && ERR_RE.test(sb) && !/saved|gesichert|posted|created|changed/i.test(sb))) return { ok: false, reason: `SAP says: ${sb || 'error indicator shown'}`, statusbar: sb }
    return { ok: true, note, statusbar: sb, ...extra }
  }

  async qmScreenIssue(step) {
    const p = this.page
    if (p.isClosed()) return browserLostReason
    const screen = await captureDom(p)
    const popup = await popupText(p)
    if (await isLoginPage(p) || shellTitle.test(screen.title.trim()) || sessionLost.test(popup) || !screen.els.some(e => e.k === 'input' || e.k === 'button')) {
      return 'SAP is not on a usable task screen. Restore the exact document or evidence screen before continuing.'
    }
    const checked = await this.verify('SAP screen checked')
    if (!checked.ok) return checked.reason
    if (popup && ERR_RE.test(popup)) return 'SAP has an open error dialog. Review it on the canvas before continuing.'
    if (!step || !qmEvidenceTitles[step.name]) return null
    const bodyText = await p.evaluate(() => {
      const read = (doc) => {
        const values = [...doc.querySelectorAll('input:not([type=hidden]):not([type=password])')].filter(el => {
          const box = el.getBoundingClientRect()
          return box.width > 0 && box.height > 0 && doc.defaultView.getComputedStyle(el).visibility !== 'hidden'
        }).map(el => el.value)
        return [doc.body?.innerText || '', ...values].join('\n')
      }
      const frames = [...document.querySelectorAll('iframe')].filter(el => el.getBoundingClientRect().width > 20 && el.getBoundingClientRect().height > 20)
      return [read(document), ...frames.map(el => el.contentDocument ? read(el.contentDocument) : '')].join('\n')
    })
    const issue = qmEvidenceIssue(step.name, screen.title, bodyText, this.plan.data.material)
    if (issue) return issue
    const expectedLot = this.ctx.vars.lotNumber
    if (step.name === 'qm-lab2-t8-valuated' && /^\d{8,14}$/.test(expectedLot || '')) {
      const lots = new Set(screen.els.filter(e => e.k === 'input' && /^(?:Inspection|Insp\.?)\s+Lot(?:\s+(?:Number|No\.?))?:?$/i.test(e.t) && /^\d{8,14}$/.test(e.v.trim()))
        .map(e => e.v.trim().replace(/^0+/, '')))
      if (lots.size !== 1 || !lots.has(expectedLot.replace(/^0+/, ''))) return `The inspection lot field must show Task 7 lot ${expectedLot} before capture. Verify the lot against the original goods issue.`
    }
    return null
  }

  async exec(s) {
    const p = this.page, d = this.plan.data
    const sub = (v) => subst(v, this.ctx.vars)
    this.target = null
    const display = this.job.packId === 'it2406_07_lab1' && ['QS23', 'QS42'].includes(this.screen?.txn) && this.screen.task === s.task
    const checker = s.op === 'validate' && this.job.packId === 'it2406_pt1' && this.plan.validate
    if (this.readOnly && !['txn', 'fioriApp', 'shot', 'expectText'].includes(s.op) && !checker && !(display && (s.op === 'fill' || (s.op === 'key' && ['Enter', 'F8'].includes(s.press))))) {
      return { ok: false, soft: true, reason: `${s.label || s.op} blocked in read-only mode` }
    }
    if (s.op === 'validate') return this.validateTask(s)
    if (s.op === 'qmTransferLookup') {
      if (this.job.packId !== 'it2406_07_pt1' || this.screen?.code !== 'LB11' || s.task !== 11) return { ok: false, reason: 'Verified LB11 entry is required before warehouse lookup' }
      if (!(await p.title()).includes('Display Transfer Requirement: List for Material')) return { ok: false, reason: 'The SAP warehouse lookup screen changed' }
      for (const [label, value] of [['Warehouse Number / Warehouse Complex', d.warehouse], ['Material Number', d.material], ['Plant', d.plant], ['Storage Location', d.storLoc]]) {
        const field = visibleSapInput(p, label)
        await field.fill(value, { timeout: 20000 })
        if (await field.inputValue() !== value) return { ok: false, reason: `SAP lookup field did not retain ${label}` }
      }
      await p.keyboard.press('Enter')
      await settle(p, 1200)
      const message = await statusbar(p)
      if (/no data available/i.test(message)) return { ok: false, blocked: true, reason: 'No matching warehouse transfer requirement. Verify movement 101 on the original stock transport order before attempting putaway.' }
      if (!(await p.title()).includes('Transfer Requirements for Material')) return { ok: false, reason: message || 'SAP did not open the transfer requirement list' }
      return this.verify('Opened transfer requirement list; verify the receipt reference before creating the transfer order')
    }
    if (s.op === 'manual') {
      if (s.optional && this.job.mode === 'auto') return { skipped: true, reason: `${s.label} is optional` }
      const instruction = sub(s.instruction || '')
      const values = s.values ? Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, sub(v)])) : undefined
      const resolveMissing = (value) => value.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(qmReferences, key) ? `[look up the verified ${qmReferences[key]} number]` : token)
      const missing = (value) => resolveMissing(value) !== value
      const lookup = Object.values(values || {}).some(missing) || missing(instruction)
      const prompt = { title: s.label, manual: true, required: this.qmWorkflow && !s.optional,
        instruction: this.qmWorkflow ? `${resolveMissing(instruction)}${lookup ? ' Match the referenced record to your account in SAP before proceeding.' : ''}` : instruction,
        values: this.qmWorkflow && values ? Object.fromEntries(Object.entries(values).filter(([, v]) => !missing(v))) : values }
      const priorMessage = this.qmWorkflow && qmSuccessPatterns[s.task] ? await statusbar(p) : ''
      while (!this.aborted) {
        if (this.qmWorkflow && p.isClosed()) return { ok: false, blocked: true, reason: browserLostReason }
        const dcs = await this.handoff(prompt, s.key)
        if (dcs === 'abort' || this.aborted) return { redo: true }
        if (dcs === 'browser_lost' || (this.qmWorkflow && p.isClosed())) return { ok: false, blocked: true, reason: browserLostReason }
        if (dcs === 'skip') return { skipped: true, reason: s.label }
        if (!this.qmWorkflow) return { ok: true, warn: true, manual: true, note: `${s.label}: done by operator`, statusbar: await statusbar(p) }
        let problem
        try {
          await settle(p, 500)
          problem = await this.qmScreenIssue()
        } catch {
          problem = 'SAP could not be read reliably after the handoff.'
        }
        if (!problem) {
          const message = await statusbar(p)
          const ref = qmSuccessReference(s.task, priorMessage, message)
          if (ref && !this.ctx.vars[ref[0]]) {
            this.ctx.vars[ref[0]] = ref[1]
            this.ev('info', `SAP message reference: ${ref[0]} ${ref[1]}. Verify against document history before posting.`, s.key)
          }
          return { ok: true, warn: true, manual: true, note: `${s.label}: acknowledged by operator; document identity and outcome not independently verified`, statusbar: message }
        }
        // Recheck only; do not put the original Save/Post directions back on screen.
        Object.assign(prompt, { title: 'Recheck SAP before continuing', error: problem, values: undefined,
          instruction: 'Resolve the visible issue, then reopen the exact SAP document or its history and verify the outcome before continuing. Do not repeat an uncertain Save or Post.' })
      }
      return { redo: true }
    }
    if (s.op !== 'shot') this.rctx.vars.fastShot = false
    if (s.op === 'txn' || s.op === 'fioriApp') {
      this.screen = null
      const ctx = { ...this.ctx, password: this.secret }
      const route = qmEntry(this.job.packId, s)
      if (this.qmWorkflow && !route) return { ok: false, reason: `No verified WebGUI route is configured for QM task ${s.task}` }
      const r = route ? await gotoTxn(p, ctx, route.code, route.expectedTitle) : s.op === 'txn' ? await gotoTxn(p, ctx, s.code) : await openFioriApp(p, ctx, sub(s.app || ''), sub(s.hash || ''), s.txn || '')
      this.ctx.host = ctx.host
      if (!r.ok) return r
      const w = s.code === 'CJ20N' && !this.readOnly ? await projectBuilderWelcome(p) : []
      const verified = await this.verify(r.note || `${route?.code || s.code} open${w.length ? ` (${w.join('; ')})` : ''}`, { warn: r.warn })
      if (verified.ok) this.screen = route ? { ...s, ...route } : s
      return verified
    }
    if (s.op === 'click') { const hit = await clickButton(p, s.names.map((n) => (n instanceof RegExp ? n : sub(n)))); return hit ? { ok: true, note: `Clicked ${hit.t}` } : (s.optional ? { ok: true, note: `Button ${s.names[0]} not present` } : { ok: false, reason: `Button ${s.names.join(' / ')} not found` }) }
    if (s.op === 'captureVar') {
      const val = await captureVar(p, s.pattern)
      if (!val) return s.optional ? { ok: true, warn: true, note: `Could not capture ${s.varName}` } : { ok: false, reason: `Could not extract ${s.varName} matching /${s.pattern}/` }
      this.ctx.vars[s.varName] = val
      return { ok: true, note: `Captured ${s.varName} = ${val}`, readback: val }
    }
    if (s.op === 'dismiss') { const r = await handlePopups(p, (s.buttons || []).map((b) => new RegExp(`^${b}$`, 'i'))); return { ok: true, note: r ? `Popup handled: ${r.clicked || 'left open'}` : 'No popup' } }
    if (s.op === 'key') { await p.keyboard.press(s.press); await settle(p, 900); if (!display) await handlePopups(p, [/^Yes$/i, /^Continue$/i, /^OK$/i]); return this.verify(`${s.press} pressed`) }
    if (s.op === 'tab') { const t = await clickTab(p, s.names); if (!t) return s.optional ? { ok: true, note: 'Tab not present, continuing' } : { ok: false, reason: `Tab ${s.names.join(' / ')} not found` }; return { ok: true, note: `Tab ${t.t}` } }
    if (s.op === 'shot') {
      await settle(p, 500)
      if (this.qmWorkflow && !this.readOnly) {
        const problem = await this.qmScreenIssue(s)
        if (problem) return { ok: false, reason: problem }
      }
      await this.evidence(s.name, s.caption, s.task)
      return { ok: true, note: `Screenshot ${s.name}` }
    }
    if (s.op === 'save') return saveProject(this.rctx, s)
    if (s.op === 'recipe') {
      const fn = RECIPES[s.name]
      if (!fn) return { ok: false, reason: `Unknown recipe ${s.name}` }
      const r = await fn(this.rctx, reviveArgs(s.args))
      return r.ok ? { ...r, statusbar: r.statusbar || await statusbar(p) } : r
    }
    if (s.op === 'openProject') {
      const r = await gotoTxn(p, this.ctx, 'CJ20N'); if (!r.ok) return r
      await projectBuilderWelcome(p)
      await handlePopups(p, [/^Continue$/i, /^Cancel$/i])
      const hit = (await openProject(p, s.project)) ? s.project : null
      if (!hit) return { ok: false, reason: `Could not open ${s.project} from the worklist or Open dialog` }
      await settle(p, 2500)
      if (/not all objects were locked|locked by|is currently being processed/i.test(await statusbar(p)) || /Display (project|network)/i.test(await p.title())) {
        this.lockTries = (this.lockTries || 0) + 1
        if (this.lockTries > 2) return { ok: false, reason: `${s.project} opens in display mode: still locked after releasing stale locks twice` }
        const lk = await clearOwnLocks(p, this.ctx)
        this.ev(lk.ok ? 'warn' : 'error', lk.ok ? `Released ${lk.cleared} stale SAP lock(s) of ${this.ctx.user} left by an earlier session` : `Project locked: ${lk.reason}`, s.key)
        if (!lk.ok) return { ok: false, reason: `${s.project} is locked and the lock could not be released: ${lk.reason}` }
        return { redo: true }
      }
      this.lockTries = 0
      const title = await p.title()
      if (!title.includes(s.project)) return { ok: false, reason: `${s.project} not open, title is "${title}"` }
      this.rctx.vars.project = s.project
      await expandProjectTree(p)
      const net = (await treeRows(p)).map((r) => r.ident.match(/^(\d{5,})$/)).find(Boolean)
      if (net) this.rctx.vars.network = net[1]; else delete this.rctx.vars.network
      this.rctx.dirty = false
      return { ok: true, note: `${s.project} open${net ? `, network ${net[1]}` : ''}`, readback: title }
    }
    if (s.op === 'node') { const t = await selectNode(p, s.text); return t ? { ok: true, note: `Selected ${t}` } : { ok: false, reason: `Tree node ${s.text.join(' / ')} not found` } }
    if (s.op === 'overview') {
      const sel = /^\d{4}$/.test(s.node) ? { act: s.node } : { ident: s.node, level: s.level ?? 1 }
      const t = await selectTreeObject(p, sel)
      if (!t.ok) return t
      if (t.network) this.rctx.vars.network = t.network
      const b = await clickTitle(p, s.button) || await clickButton(p, s.button)
      if (!b) return { ok: false, reason: `Button ${s.button.join(' / ')} not found` }
      return { ok: true, note: `${b.t} on ${t.header.join(' / ')}` }
    }
    if (s.op === 'menu') { const r = await clickMenu(p, s.path); if (!r.ok) return r; await handlePopups(p); return this.verify(`Menu ${s.path.join(' > ')}`) }
    if (s.op === 'expect') { const sb = await statusbar(p); return new RegExp(s.statusbar, 'i').test(sb) ? { ok: true, note: `Status bar: ${sb}`, statusbar: sb } : { ok: false, reason: `Expected status /${s.statusbar}/, got "${sb}"` } }
    if (s.op === 'expectText') { await settle(p, 800); const found = (await Promise.all(p.frames().map((f) => f.getByText(s.text, { exact: true }).locator('visible=true').count().catch(() => 0)))).some(Boolean); return found ? { ok: true, note: `Found ${s.text}`, readback: s.text } : { ok: false, reason: `Value ${s.text} not on screen. Verify the report manually.` } }
    if (s.op === 'expectField') { const f = await findByLabel(p, s.titles); if (!f) return { ok: false, reason: `Field ${s.titles[0]} not found` }; if (s.contains) return String(f.v).includes(s.contains) ? { ok: true, note: `${f.t} = ${f.v}`, readback: f.v } : { ok: false, reason: `${f.t} is "${f.v}", expected to contain ${s.contains}` }; const v = (f.v || '').replace(/[^\d.,]/g, ''); return parseFloat(v.replace(/,/g, '')) === Number(s.value) ? { ok: true, note: `${f.t} = ${f.v}`, readback: f.v } : { ok: false, reason: `${f.t} is "${f.v}", expected ${s.value}` } }
    if (s.op === 'popupField') {
      const txt = await waitPopup(p, new RegExp(s.titles.map(escRe).join('|'), 'i'), s.wait || 8000) || await popupText(p)
      if (!txt) return s.optional ? { ok: true, note: 'No popup, value not required' } : { ok: false, reason: 'Popup not shown' }
      const f = await findByLabel(p, s.titles) || (new RegExp(s.titles.map(escRe).join('|'), 'i').test(txt) ? await popupInput(p) : null)
      if (!f) return s.optional ? { ok: true, warn: true, note: `Popup "${txt.slice(0, 60)}" without ${s.titles[0]}` } : { ok: false, reason: `${s.titles[0]} not in popup` }
      await typeInto(p, f, s.value); await p.keyboard.press('Enter'); await settle(p, 1200)
      return this.verify(`${s.titles[0]} = ${s.value}`)
    }
    if (s.op === 'fill') {
      const fields = []
      for (const [labels, raw] of s.fields) {
        const f = await findByLabel(p, labels)
        if (!f || f.ro) return { ok: false, reason: `Editable field "${labels[0]}" not found on screen` }
        fields.push([f, labels[0], sub(raw)])
      }
      for (const [f, , v] of fields) {
        this.target = f.id
        await typeInto(p, f, v)
      }
      await p.keyboard.press('Tab'); await settle(p, 400)
      return { ok: true, note: fields.map(([, name, value]) => `${name}=${value}`).join(', ') }
    }
    if (s.op === 'clear') { let n = 0; for (const t of s.titles) { const f = await findByLabel(p, [t]); if (f && f.v) { await typeInto(p, f, ''); n++ } } return { ok: true, note: `Cleared ${n} field(s)` } }
    if (s.op === 'check') {
      const els = (await captureDom(p)).els.filter((e) => e.k === 'check' || e.k === 'input')
      const hit = els.find((e) => s.titles.some((t) => new RegExp(t, 'i').test(e.t)))
      if (!hit) return s.optional ? { ok: true, note: `${s.titles[0]} not present` } : { ok: false, reason: `Checkbox ${s.titles[0]} not found` }
      if (hit.v !== 'true') { await p.mouse.click(hit.x + 6, hit.y + hit.h / 2); await settle(p, 300) }
      return { ok: true, note: `${s.titles[0]} ticked` }
    }
    if (s.op === 'grid') { const r = await this.gridOp(s); if (r.ok) this.rctx.dirty = true; return r }
    return { ok: false, reason: `Unknown op ${s.op}` }
  }

  async validateTask(s) {
    if (s.evidenceOnly || !s.checks.length) return { ok: true, warn: true, note: `Task ${s.task}: screenshot task, check the evidence image by eye`, readback: 'evidence only' }
    this.checker = this.checker || new Checker(this.page, this.ctx, this.plan.data)
    const res = await this.checker.run(s.checks)
    const detail = res.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.check}: ${r.detail}`).join(' | ')
    if (s.checks.some((c) => ['labor', 'invoice', 'finalActual', 'reportRuns', 'plan8000'].includes(c)) && !this.reportShot) { this.reportShot = true; await this.evidence('v-report', 'Validate: cost report as read', s.task).catch(() => {}) }
    if (res.length && res.every((r) => r.ok)) return { ok: true, note: `Task ${s.task} verified in SAP: ${detail}`, readback: detail }
    return { ok: false, soft: true, reason: `Task ${s.task} not complete in SAP: ${detail || 'no result'}` }
  }

  async gridOp(s) {
    const p = this.page
    const want = [...s.rows]
    const written = []
    for (let round = 0; round < 6 && want.length; round++) {
      const all = await grids(p)
      const spec = { ...s.columns, ...(s.match ? { __key: s.match.columns } : {}) }
      const g = all.find((g) => { const c = resolveColumns(g, spec, s.fallback); return Object.keys(s.columns).every((k) => c[k] != null) }) || (s.fallback ? all[0] : null)
      if (!g) return { ok: false, reason: `No table with columns ${Object.values(s.columns).map((x) => x[0]).join(', ')}` }
      const cols = resolveColumns(g, spec, s.fallback)
      const missing = Object.keys(s.columns).filter((k) => cols[k] == null)
      if (missing.length) return { ok: false, reason: `Columns not located: ${missing.join(', ')}. Headers seen: ${Object.values(g.colHdr).slice(0, 12).join(' | ')}` }
      let progress = 0
      if (s.match) {
        for (const r of [...want]) {
          const row = g.rows.find((ri) => normalize(g.cells[`${ri},${cols.__key}`]?.v) === normalize(r[s.match.key]))
          if (row == null) continue
          for (const k of Object.keys(s.columns)) { const w = await writeCell(p, g.id, row, cols[k], r[k]); if (!w.ok) return w }
          want.splice(want.indexOf(r), 1); written.push({ row, r }); progress++
        }
      } else {
        const keyCol = cols[Object.keys(s.columns)[0]]
        const existing = new Set(g.rows.map((ri) => normalize(g.cells[`${ri},${keyCol}`]?.v)).filter(Boolean))
        for (const r of [...want]) if (existing.has(normalize(r[Object.keys(s.columns)[0]]))) { const row = g.rows.find((ri) => normalize(g.cells[`${ri},${keyCol}`]?.v) === normalize(r[Object.keys(s.columns)[0]])); for (const k of Object.keys(s.columns)) { const cur = g.cells[`${row},${cols[k]}`]?.v; if (typeof r[k] !== 'boolean' && normalize(cur) !== normalize(r[k])) { const w = await writeCell(p, g.id, row, cols[k], r[k]); if (!w.ok) return w } } want.splice(want.indexOf(r), 1); written.push({ row, r }); progress++ }
        const empty = g.rows.filter((ri) => !normalize(g.cells[`${ri},${keyCol}`]?.v))
        for (const row of empty) {
          const r = want.shift(); if (!r) break
          this.target = `${g.id}[${row},${keyCol}]`
          for (const k of Object.keys(s.columns)) { const w = await writeCell(p, g.id, row, cols[k], r[k]); if (!w.ok) return w }
          written.push({ row, r }); progress++
        }
      }
      if (want.length) {
        await p.keyboard.press('Enter'); await settle(p, 1500)
        if (!progress) {
          const last = g.rows[g.rows.length - 1]
          const cell = g.cells[`${last},${cols[Object.keys(s.columns)[0]]}`]
          if (cell) { await p.mouse.move(cell.x + 5, cell.y + 5); await p.mouse.wheel(0, 600); await settle(p, 1000) }
          if (round >= 3) break
        }
      }
    }
    if (want.length) return { ok: false, reason: `${want.length} row(s) not written: ${want.map((r) => Object.values(r)[0]).join(', ')}` }
    await p.keyboard.press('Enter'); await settle(p, 1500)
    await handlePopups(p, [/^Continue$/i, /^OK$/i, /^Yes$/i])
    const after = await grids(p)
    const g = after[0]
    let verified = 0
    if (g) {
      const keyName = s.match ? s.match.key : Object.keys(s.columns)[0]
      const cols = resolveColumns(g, { ...s.columns, ...(s.match ? { __key: s.match.columns } : {}) }, s.fallback)
      const kc = s.match ? cols.__key : cols[keyName]
      const vals = new Set(g.rows.map((ri) => normalize(g.cells[`${ri},${kc}`]?.v)))
      verified = s.rows.filter((r) => vals.has(normalize(r[keyName]))).length
    }
    const base = await this.verify(`${s.label}: ${written.length} row(s) written, ${verified} read back`, { readback: `${verified}/${s.rows.length} rows present after Enter` })
    if (base.ok && verified < s.rows.length) return { ...base, warn: true, note: `${base.note}. Some rows scrolled out of view, check them on the canvas.` }
    return base
  }
}

const normalize = (v) => String(v ?? '').trim().toUpperCase().replace(/^0+(?=\d)/, '').replace(/\s+/g, ' ')
const subst = (v, vars = {}) => {
  const y = new Date().getFullYear(), t = new Date()
  let out = String(v)
    .replace('{YEAR+1}', String(y + 1))
    .replace('{YEAR}', String(y))
    .replace('{MONTH}', String(t.getMonth() + 1).padStart(2, '0'))
    .replace('{TODAY}', `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${y}`)
  for (const [k, val] of Object.entries(vars || {})) {
    if (val != null) out = out.split(`{${k}}`).join(String(val))
  }
  return out
}
const valuesOf = (s, vars = {}) => {
  if (s.rows) return Object.fromEntries(s.rows.slice(0, 16).map((r, i) => [`Row ${i + 1}`, Object.values(r).map((v) => (v === true ? 'X' : subst(v, vars))).join(' · ')]))
  if (s.fields) return Object.fromEntries(s.fields.map(([l, v]) => [l[0], subst(v, vars)]))
  if (s.value) return { [s.titles?.[0] || 'Value']: subst(s.value, vars) }
  return undefined
}

const STARTED = Date.now()
const RUNNER_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_DIR = join(RUNNER_DIR, '..')
const SUPERVISED = !!(process.env.INVOCATION_ID || process.env.pm_id || process.env.RUNNER_SUPERVISED)
const AUTO_UPDATE = process.env.AUTO_UPDATE !== 'false'
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) } return false }
let updateTriedAt = 0

function selfUpdate(latest) {
  if (!AUTO_UPDATE || !newer(latest, VERSION) || Date.now() - updateTriedAt < 30 * 60 * 1000) return false
  updateTriedAt = Date.now()
  if (!existsSync(join(REPO_DIR, '.git'))) { log(`NOTE runner ${latest} is available; this copy is not a git checkout, update it by hand`); return false }
  try {
    const lock = () => { try { return readFileSync(join(RUNNER_DIR, 'package-lock.json'), 'utf8') } catch { return '' } }
    const before = lock()
    log(`Updating runner ${VERSION} -> ${latest}: git pull`)
    execFileSync('git', ['-C', REPO_DIR, 'pull', '--ff-only'], { stdio: 'inherit', timeout: 120000 })
    if (lock() !== before) execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: RUNNER_DIR, stdio: 'inherit', timeout: 600000 })
    const now = (readFileSync(join(RUNNER_DIR, 'src', 'version.mjs'), 'utf8').match(/'([\d.]+)'/) || [])[1]
    if (now === VERSION) { log('Update pulled nothing new; staying on', VERSION); return false }
    if (!SUPERVISED) { log(`Runner ${now} downloaded. Restart this process (npm start) to use it.`); return false }
    log(`Runner ${now} installed, restarting`)
    return true
  } catch (e) { log('WARN auto-update failed:', e.message); return false }
}

async function main() {
  log(`Runner ${VERSION} → ${CONTROL} · SAP ${SAP_HOST}/${SAP_CLIENT} · local accounts: ${Object.keys(LOCAL).join(', ') || 'none'} · ${HEADLESS ? 'headless' : 'headed'} · ${MAX_JOBS} parallel job(s)`)
  if (MAX_JOBS > FIT_JOBS) log(`NOTE MAX_JOBS=${MAX_JOBS} but this machine has memory for about ${FIT_JOBS}; SAP tabs may crash`)
  const browser = await chromium.launch({ headless: HEADLESS, args: ['--disable-dev-shm-usage', '--disable-gpu', ...(totalmem() < 1.6e9 ? ['--js-flags=--max-old-space-size=384', ...(MAX_JOBS === 1 ? ['--renderer-process-limit=1'] : [])] : [])] })
  const hello = async () => {
    let sap = null
    try { const t = Date.now(); const r = await fetch(webgui(SAP_HOST, SAP_CLIENT), { redirect: 'manual', signal: AbortSignal.timeout(15000) }); sap = { ok: r.status < 500, status: r.status, ms: Date.now() - t } } catch (e) { sap = { ok: false, error: e.message } }
    const info = { version: VERSION, host: hostname(), platform: `${process.platform}/${process.arch}`, node: process.version, cpus: cpus().length, memMb: Math.round(totalmem() / 1048576), chromium: browser.version(), headless: HEADLESS, accounts: Object.keys(LOCAL), accountsWithPassword: Object.entries(LOCAL).filter(([, p]) => p).map(([u]) => u), sapHost: SAP_HOST, sapClient: SAP_CLIENT, sap, startedAt: STARTED, maxJobs: MAX_JOBS, only: ONLY }
    const r = await call('/hello', { info }).catch((e) => { if (!e.quota) log('WARN hello', e.message); return null })
    if (r?.latest && r.latest !== VERSION && !hello.warned) { hello.warned = true; log(`NOTE site expects runner ${r.latest}, this is ${VERSION}${AUTO_UPDATE ? '; will update itself when idle' : '. git pull && npm install'}`) }
    hello.latest = r?.latest || hello.latest
  }
  await hello()
  setInterval(hello, 5 * 60 * 1000)
  let idle = 0
  const active = new Map()
  const jobIds = new Map()
  for (;;) {
    try {
      if (active.size < MAX_JOBS) {
        const r = await call('/claim', { accounts: Object.keys(LOCAL), only: ONLY, busy: [...active.keys()], active: [...jobIds.values()] })
        if (r.job) {
          idle = 0
          log(`Job #${r.job.id} ${r.job.sapUser} tasks ${r.job.tasks.join(',')} (${r.plan.steps.length} steps), slot ${active.size + 1}/${MAX_JOBS}`)
          jobIds.set(r.job.sapUser, r.job.id)
          const run = new Job(r.job, r.plan, browser).start().catch((e) => log('ERROR job', r.job.id, e.message)).finally(() => { active.delete(r.job.sapUser); jobIds.delete(r.job.sapUser) })
          active.set(r.job.sapUser, run)
          if (MAX_JOBS === 1) await run
          continue
        }
        if (++idle % 60 === 1) log(`Waiting for jobs${ONLY.length ? ` (only ${ONLY.join(', ')})` : ''}`)
      }
    } catch (e) { if (!e.quota) log('WARN', e.message) }
    if (!active.size && hello.latest && selfUpdate(hello.latest)) { await browser.close().catch(() => {}); process.exit(0) }
    await sleep(quotaActive() && !active.size ? 30000 : idle > 20 ? 5000 : 3000)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!CONTROL || !TOKEN) { process.stderr.write('Set CONTROL_URL and RUNNER_TOKEN in runner/.env\n'); process.exit(1) }
  process.on('SIGINT', () => process.exit(0))
  main().catch((e) => { process.stderr.write(`${e.stack}\n`); process.exit(1) })
}
