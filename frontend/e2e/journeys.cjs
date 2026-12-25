/* Main journeys in a real browser, against the fake backend. No keys needed.
 *
 *   npm run e2e                 all journeys
 *   npm run e2e -- save users   only journeys whose name contains a word
 *
 * Needs, besides `npm install`:
 *   - Playwright with Chromium. It is NOT in package.json on purpose. Install it once with
 *     `npm i -g playwright && npx playwright install chromium`, then set NODE_PATH="$(npm root -g)".
 *   - A Python with backend/requirements.txt installed: an active venv, or PYTHON=/path/to/python.
 * Starts and stops its own servers (ports 8391 and 5391). Exits 1 when a journey fails.
 */
const { spawn } = require('node:child_process')
const path = require('node:path')
const assert = require('node:assert/strict')

let chromium
try { ({ chromium } = require('playwright')) } catch {
  console.error('Playwright was not found. See the top of e2e/journeys.cjs.')
  process.exit(1)
}

const API = 'http://localhost:8391'
const WEB = 'http://localhost:5391'
const FRONTEND = path.join(__dirname, '..')
const TOKEN_KEY = 'sb-ghmrevxqhyrfirtvyghq-auth-token'
const JD = 'Junior Python Developer\nBuild REST APIs in Python and FastAPI.\nWrite SQL queries for PostgreSQL.\nWork with a small team and use Git every day.'
const ANSWER = 'In my college project I built a REST API in Python because the team needed it, and it cut loading time by 40%.'

// ---- servers ----
const servers = []
function start(command, args, env = {}) {
  const child = spawn(command, args, { cwd: FRONTEND, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.log = ''
  for (const out of [child.stdout, child.stderr]) out.on('data', d => { child.log = (child.log + d).slice(-3000) })
  child.on('error', e => { child.log += e.message; child.failed = true })
  servers.push(child)
  return child
}
async function up(url, child) {
  for (let i = 0; i < 100; i++) {
    if (child.failed || child.exitCode !== null) break
    if (await fetch(url).then(r => r.ok, () => false)) return
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error(`${url} did not start:\n${child.log}`)
}
const stop = () => servers.forEach(s => s.kill())
process.on('exit', stop)
process.on('SIGINT', () => process.exit(130))

// ---- helpers ----
const mode = (body) => fetch(`${API}/__test__/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const history = (uid) => fetch(`${API}/interview/history/${uid}`, { headers: { Authorization: `Bearer test-token-${uid}` } }).then(r => r.json()).then(d => d.history)
const login = (uid, email) => ({
  access_token: `test-token-${uid}`, token_type: 'bearer', expires_in: 360000, expires_at: 4102444800, refresh_token: 'x',
  user: { id: uid, email, aud: 'authenticated', app_metadata: {}, user_metadata: {} },
})

async function open(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  context.setDefaultTimeout(15000)
  // Supabase login: whoever signs in with the form becomes u2.
  await context.route(/supabase\.co/, r => r.fulfill({ json: login('u2', 'bala@example.com'), headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }))
  const page = await context.newPage()
  await page.goto(`${WEB}/login`)
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name })
  const question = (n) => page.getByText(`Question ${n} of 3`).waitFor()
  return {
    context, page, errors, button, question,
    setup: async () => {
      await page.goto(`${WEB}/setup`)
      await page.fill('#jd', JD)
      await page.locator('#count').fill('3')
      await button('Start interview').click()
      await question(1)
    },
    type: async (n, text = ANSWER) => {
      await question(n)
      await button('Type instead').click()
      await page.fill('textarea', text)
      await button('Submit answer').click()
    },
    speak: async (n) => {
      await question(n)
      await button('Start answering').click()
      await button('Done answering').waitFor()
      await page.waitForTimeout(1200)
      await button('Done answering').click()
    },
    signInAsU2: async () => {
      await button('Sign out').click()
      await page.fill('#email', 'bala@example.com')
      await page.fill('#password', 'secret1')
      await page.locator('form button').click()
      await page.getByText('Hi, Bala').waitFor()
    },
    scorecard: async () => {
      await page.waitForURL('**/scorecard/**')
      await page.getByRole('heading', { name: 'Your marked answers' }).waitFor()
    },
    scores: () => page.locator('.sc-grid b').allTextContents(),
  }
}
const mean = (scores) => (Math.round((scores.reduce((a, b) => a + Number(b), 0) / scores.length) * 10) / 10).toFixed(1)

// ---- journeys ----
const journeys = {
  'voice interview, then reopen it from the dashboard': async (s) => {
    await s.setup()
    for (const n of [1, 2, 3]) await s.speak(n)
    await s.scorecard()
    const overall = await s.page.locator('.sc-score .hand').textContent()
    assert.equal(overall, mean(await s.scores()))
    assert.ok(await s.page.locator('.sc mark').count(), 'the answer has marked words')
    await s.page.getByRole('link', { name: 'Dashboard' }).click()
    const row = s.page.locator('.db-list li').first()
    assert.ok((await row.locator('.db-score b').textContent()).startsWith(overall))
    await row.getByRole('link').first().click()
    await s.scorecard()
  },
  'typed interview: a skipped question is 0': async (s) => {
    await s.setup()
    await s.type(1)
    await s.type(2)
    await s.question(3)
    await s.button('Skip question').click()
    await s.scorecard()
    const scores = await s.scores()
    assert.equal(scores[2], '0.0')
    assert.equal(await s.page.locator('.sc-score .hand').textContent(), mean(scores))
  },
  'refresh keeps answers and the draft': async (s) => {
    await s.setup()
    await s.type(1)
    await s.question(2)
    await s.button('Type instead').click()
    await s.page.fill('textarea', 'Half a sentence about my')
    await s.page.reload()
    await s.question(2)
    assert.equal(await s.page.locator('textarea').inputValue(), 'Half a sentence about my')
    await s.page.fill('textarea', ANSWER)
    await s.button('Submit answer').click()
    await s.type(3)
    await s.scorecard()
    assert.equal((await s.scores()).length, 3)
  },
  'failed score is not scored, never 0': async (s) => {
    await mode({ fail: { evaluate: { times: 1, status: 429, retry_after: 3600 } } })
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    await s.button('Finish without it').click()
    await s.scorecard()
    const scores = await s.scores()
    assert.equal(scores[0], '–')
    assert.equal(await s.page.locator('.sc-score .hand').textContent(), mean(scores.slice(1)))
    assert.equal((await history('u1'))[0].results[0].final_score, null)
  },
  'failed save keeps the results and retries once': async (s) => {
    await mode({ fail: { save: 1 } })
    const before = (await history('u1')).length
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    await s.button('Try saving again').dblclick()
    await s.scorecard()
    assert.equal((await history('u1')).length, before + 1)
  },
  'oldest scorecard opens and can be retried': async (s) => {
    const old = (await history('u1')).at(-1)
    await s.page.goto(`${WEB}/scorecard/${old.id}`)
    await s.scorecard()
    assert.deepEqual(await s.scores(), ['5.5', '4.0'])
    await s.button('Retry same questions').click()
    await s.page.getByText('Question 1 of 2').waitFor()
  },
  'two users on one browser': async (s) => {
    const { page } = s
    await s.setup()
    await s.type(1) // u1 leaves an unfinished interview behind
    await s.question(2)
    await page.goto(`${WEB}/dashboard`)
    await page.locator('.db-list a').first().click()
    await s.scorecard()
    const card = await page.evaluate(() => window.history.state.idx)
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await s.signInAsU2()
    assert.equal(await s.button('Discard').count(), 0, "u2 sees u1's unfinished interview")
    // Pick the scorecard from the back button's list. React Router numbers its history entries.
    await page.evaluate((idx) => window.history.go(idx - window.history.state.idx), card)
    await page.waitForTimeout(1000)
    const seen = await page.locator('main').innerText()
    assert.ok(!seen.includes('Junior Python Developer'), `u2 sees u1's interview at ${page.url()}`)
  },
  'users switch while results are being saved': async (s) => {
    const { page } = s
    const before = (await history('u1')).length
    await s.setup()
    for (const n of [1, 2]) await s.type(n)
    await mode({ delay: { summary: 4 } })
    await s.type(3)
    await page.getByText('Writing your summary.').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.signInAsU2()
    await page.waitForTimeout(4500) // the summary has arrived by now
    assert.equal((await history('u2')).length, 0, "u1's interview was saved to u2's account")
    assert.equal((await history('u1')).length, before)
    // u1 comes back and finishes it.
    await mode({ delay: { summary: 0 } })
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
    await page.goto(`${WEB}/dashboard`)
    await page.getByRole('link', { name: 'Continue' }).click()
    await s.scorecard()
    assert.equal((await history('u1')).length, before + 1)
  },
  'save reply lost, then retried: one row, one summary': async (s) => {
    const before = (await history('u1')).length
    let summaries = 0
    s.page.on('request', r => { if (r.url().endsWith('/evaluate/summary') && r.method() === 'POST') summaries++ })
    await s.context.route('**/interview/save', async r => { await r.fetch(); await r.abort() }) // stored, but the browser never hears it
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    const retry = s.button('Try saving again')
    await retry.click()
    await retry.waitFor()
    await s.button('View results anyway').click()
    await s.page.getByText('Not saved yet').waitFor()
    await s.context.unroute('**/interview/save')
    await retry.click()
    await s.scorecard()
    assert.equal(summaries, 1)
    assert.equal((await history('u1')).length, before + 1)
  },
  'back while recording asks first': async (s) => {
    const { page } = s
    const dialog = page.getByRole('dialog')
    await s.setup()
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    for (const leave of [() => page.goBack(), () => page.getByRole('link', { name: 'Leave' }).click()]) {
      await leave()
      await dialog.waitFor()
      await s.button('Stay here').click()
      await dialog.waitFor({ state: 'detached' })
      assert.match(page.url(), /\/interview$/)
    }
    await page.waitForTimeout(800)
    await s.button('Done answering').click() // still recording
    await s.question(2)
    await page.goBack() // nothing to lose now
    await page.waitForURL('**/setup')
    await s.button('Resume').click()
    await s.question(2)
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    await page.goBack()
    await dialog.getByRole('button', { name: 'Leave' }).click()
    await page.waitForURL('**/setup')
  },
}

;(async () => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const api = start(python, [path.join(FRONTEND, '../backend/tests/fake_server.py'), '--port', '8391'], { PYTHONDONTWRITEBYTECODE: '1' })
  const web = start(process.execPath, [path.join(FRONTEND, 'node_modules/vite/bin/vite.js'), '--port', '5391', '--strictPort'], { VITE_API_URL: API })
  await Promise.all([up(`${API}/`, api), up(`${WEB}/`, web)])
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  const wanted = process.argv.slice(2)
  let failed = 0
  for (const [name, run] of Object.entries(journeys)) {
    if (wanted.length && !wanted.some(w => name.includes(w))) continue
    await mode({ reset: true })
    const s = await open(browser)
    try {
      await run(s)
      assert.deepEqual(s.errors, [], 'no page errors')
      console.log(`ok    ${name}`)
    } catch (e) {
      failed++
      console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`)
    }
    await s.context.close()
  }
  await browser.close()
  console.log(failed ? `${failed} failed` : 'All journeys passed')
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e.message); process.exit(1) })
