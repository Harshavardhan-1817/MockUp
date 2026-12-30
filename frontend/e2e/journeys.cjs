/* Main journeys in a real browser, against the fake backend. No keys needed.
 *
 *   npm run e2e                 all journeys
 *   npm run e2e -- save users   only journeys whose name contains a word
 *
 * Needs, besides `npm install`:
 *   - Playwright with Chromium. It is NOT in package.json on purpose. Install it once with
 *     `npm i -g playwright && npx playwright install chromium`, then set NODE_PATH="$(npm root -g)".
 *   - A Python with backend/requirements.txt installed: an active venv, or PYTHON=/path/to/python.
 * Starts and stops its own servers (ports 8391 to 8395 and 5391). Exits 1 when a journey fails.
 * Journeys run side by side in lanes. Each lane has its own backend, so users and switches never mix.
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
const LANES = [API, 'http://localhost:8393', 'http://localhost:8394', 'http://localhost:8395']
const OLD_API = 'http://localhost:8392' // the backend before follow-ups, resume and company questions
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
const setMode = (api, body) => fetch(`${api}/__test__/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const readHistory = (api, uid) => fetch(`${api}/interview/history/${uid}`, { headers: { Authorization: `Bearer test-token-${uid}` } }).then(r => r.json()).then(d => d.history)
const login = (uid, email) => ({
  access_token: `test-token-${uid}`, token_type: 'bearer', expires_in: 360000, expires_at: 4102444800, refresh_token: 'x',
  user: { id: uid, email, aud: 'authenticated', app_metadata: {}, user_metadata: {} },
})

// Signs out and answers each Supabase login call by the last part of its path. A reply with a `status` is an error.
async function signedOut({ context, page }, replies) {
  const calls = []
  await context.route(/supabase\.co\/auth/, r => {
    const url = new URL(r.request().url())
    const path = url.pathname.split('/').pop()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    calls.push({ path, method: r.request().method(), redirect: url.searchParams.get('redirect_to'), body: r.request().postDataJSON() })
    const reply = replies[path] ?? { status: 500, message: `no reply set for ${path}` }
    return r.fulfill({ status: reply.status ?? 200, json: reply, headers: cors })
  })
  await page.evaluate(key => localStorage.removeItem(key), TOKEN_KEY)
  await page.goto(`${WEB}/login`)
  await page.locator('#email').waitFor()
  return calls
}

async function open(browser, api) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  context.setDefaultTimeout(15000)
  // Supabase login: whoever signs in with the form becomes u2.
  await context.route(/supabase\.co/, r => r.fulfill({ json: login('u2', 'bala@example.com'), headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }))
  // The app is built for the first lane's backend; the others are reached by changing the port.
  if (api !== API) await context.route(url => url.href.startsWith(API), r => r.continue({ url: r.request().url().replace(API, api) }))
  const page = await context.newPage()
  await page.goto(`${WEB}/login`)
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name })
  const question = (n) => page.getByText(new RegExp(`Question ${n} of \\d`)).waitFor()
  const s = {
    context, page, errors, button, question, api,
    mode: (body) => setMode(api, body),
    history: (uid) => readHistory(api, uid),
    setup: async ({ support = 'Practice', count = 3 } = {}) => {
      await page.goto(`${WEB}/setup`)
      await page.getByRole('radio', { name: new RegExp(`^${support}`) }).check()
      await page.fill('#jd', JD)
      await page.locator('#count').fill(String(count))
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
    followUp: (n) => page.locator('.rm-meta', { hasText: `Question ${n} of` }).filter({ hasText: 'Follow-up' }).waitFor(),
    answers: () => page.evaluate(() => JSON.parse(localStorage.getItem('mockup:interview:u1')).answers),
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
    // Opens u1's newest saved interview and presses "Redo this answer" of question n.
    redo: async (n) => {
      const row = (await readHistory(api, 'u1'))[0]
      await page.goto(`${WEB}/scorecard/${row.id}`)
      await s.scorecard()
      await s.redoButton(n).click()
      return row
    },
    redoButton: (n) => page.locator(`#question-${n}`).getByRole('button', { name: 'Redo this answer' }),
    inRedo: () => page.locator('.rm-meta', { hasText: 'Redo' }).waitFor(),
    typeRedo: async (text = ANSWER) => {
      await s.inRedo()
      await button('Type instead').click()
      await page.fill('textarea', text)
      await button('Submit answer').click()
    },
    // Holds back the replies of one address until open() lets them through, or fail() drops them. Nothing depends on timing.
    hold: async (address) => {
      let over = false
      let decide, arrive
      const arrived = new Promise(resolve => { arrive = resolve })
      const decision = new Promise(resolve => { decide = resolve })
      const handler = async (r) => {
        if (over || r.request().method() === 'OPTIONS') return r.fallback()
        arrive()
        return await decision === 'open' ? r.fallback() : r.abort()
      }
      await context.route(address, handler)
      const end = (how) => { over = true; decide(how) } // the route stays: taking it away can let a held request through
      return { open: () => end('open'), fail: async () => { await arrived; end('fail') } } // a request still on its way would slip through
    },
    stored: () => page.evaluate(() => JSON.parse(localStorage.getItem('mockup:interview:u1'))),
  }
  return s
}
const mean = (scores) => (Math.round((scores.reduce((a, b) => a + Number(b), 0) / scores.length) * 10) / 10).toFixed(1)

// ---- journeys ----
const journeys = {
  'voice interview, then reopen it from the dashboard': async (s) => {
    await s.setup()
    for (const n of [1, 2, 3]) await s.speak(n)
    await s.scorecard()
    const overall = await s.page.locator('.sc-score .score-figure').textContent()
    assert.equal(overall, mean(await s.scores()))
    assert.ok(await s.page.locator('.sc mark').count(), 'the answer has marked words')
    await s.page.getByRole('link', { name: 'Dashboard' }).click()
    const row = s.page.locator('.db-list li').first()
    assert.ok((await row.locator('.db-score b').textContent()).startsWith(overall))
    await row.getByRole('link').first().click()
    await s.scorecard()
  },
  'video: spoken answers can be watched, downloaded and deleted, only by their student': async (s) => {
    const { page } = s
    const videos = () => page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('mockup-videos')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const all = open.result.transaction('clips').objectStore('clips').getAll()
        all.onsuccess = () => { open.result.close(); resolve(all.result.map(c => ({ index: c.index, user: c.user, size: c.blob?.size ?? null }))) }
      }
    }))
    const requests = []
    page.on('request', r => { if (r.method() === 'POST') requests.push(r.headers()['content-type'] + (r.postDataBuffer()?.includes('video/') ? ' video' : '')) })
    await s.setup({ count: 4 })
    await page.getByLabel('Record my video when I speak').waitFor()
    assert.equal(await page.locator('.rm-rec').count(), 0)
    await s.button('Start answering').click()
    await page.locator('.rm-rec').waitFor()
    await page.waitForTimeout(2500)
    await s.button('Done answering').click()
    await s.question(2)
    assert.equal(await page.locator('.rm-rec').count(), 0)
    await s.type(2)
    await s.question(3)
    await page.getByLabel('Record my video when I speak').uncheck()
    await s.speak(3)
    await s.question(4)
    await page.getByLabel('Record my video when I speak').check()
    await s.speak(4)
    await s.scorecard()
    const kept = await videos()
    assert.deepEqual(kept.map(v => v.index).sort(), [0, 3])
    assert.ok(kept.every(v => v.size > 5000 && v.user === 'u1'), JSON.stringify(kept))
    assert.ok(!requests.some(r => r.endsWith(' video')), 'no video is sent')

    // Both can be played, and the second starts by itself after the first.
    const player = page.locator('.rp video')
    const list = page.locator('.rp-list button')
    await list.nth(1).waitFor()
    assert.deepEqual(await list.allTextContents().then(t => t.map(x => x.replace(/ \d+:\d+$/, ''))), ['Question 1', 'Question 4'])
    await page.waitForFunction(() => { const v = document.querySelector('.rp video'); return v.duration > 1.5 && v.duration < 20 && v.videoWidth > 0 })
    assert.equal(await list.first().getAttribute('aria-current'), 'true', 'measuring the length does not go on to the next')
    await page.locator('#question-1').getByRole('button', { name: 'Watch your answer' }).click()
    assert.equal(await page.locator('#question-2').getByRole('button', { name: 'Watch your answer' }).count(), 0)
    await page.waitForFunction(() => document.querySelector('.rp video').currentTime > 0.5)
    assert.ok(await player.evaluate(v => v.webkitAudioDecodedByteCount > 0), 'with sound')
    await page.locator('.rp-list li:last-child button[aria-current]').waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), s.button('Download this video').click()])
    assert.match(file.suggestedFilename(), /Question-4\.(webm|mp4)$/)

    // Nobody else is shown them, and the student still has them after signing in again.
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await page.getByText('2 videos take up').waitFor()
    assert.equal(await page.getByRole('link', { name: 'Watch video' }).count(), 1, 'only the interview that has videos')
    await page.getByRole('link', { name: 'Watch video' }).click()
    await s.scorecard()
    await player.waitFor()
    const card = page.url()
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await page.getByText('2 videos take up').waitFor()
    await s.signInAsU2()
    await page.waitForTimeout(500)
    assert.equal(await page.getByText('Your interview videos').count(), 0)
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
    await page.goto(card)
    await s.scorecard()
    await player.waitFor()
    await s.button('Delete these videos').click()
    await s.button('Delete videos').click()
    await player.waitFor({ state: 'detached' })
    await page.getByText('There is no video of this interview in this browser.').waitFor()
    assert.deepEqual(await videos(), [])
  },
  'video: goes with its answer, and a failed one is reported': async (s) => {
    const { page } = s
    const count = () => page.evaluate(() => new Promise(resolve => {
      const open = indexedDB.open('mockup-videos')
      open.onsuccess = () => {
        const all = open.result.transaction('clips').objectStore('clips').getAll()
        all.onsuccess = () => { open.result.close(); resolve(all.result.filter(c => c.blob).length) }
      }
    }))
    const settled = async (n) => { for (let i = 0; i < 40 && await count() !== n; i++) await page.waitForTimeout(100); assert.equal(await count(), n) }
    await page.setViewportSize({ width: 360, height: 640 })
    await s.setup()
    // The text can't be made, so the student types instead: that throws the recording away.
    await s.mode({ fail: { transcribe: { times: 1, status: 500 } } })
    await s.speak(1)
    await page.getByText('Your recording is kept').waitFor()
    await settled(1)
    await s.button('Type instead').click()
    await s.button('Delete and type').click()
    await settled(0)
    await page.fill('textarea', ANSWER)
    await s.button('Submit answer').click()
    // The camera goes off in the middle: the answer goes on, and the part before is kept.
    await s.question(2)
    await s.button('Start answering').click()
    await page.locator('.rm-rec').waitFor()
    await page.waitForTimeout(1500)
    await s.button('Turn off camera').click()
    await page.locator('.rm-rec').waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    await s.button('Done answering').click()
    await s.question(3)
    await settled(1)
    // No room left: said on the next screen, and on the scorecard.
    await s.button('Turn on camera').click()
    await page.getByLabel('Record my video when I speak').waitFor()
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (v) { if (v.blob) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, v) }
    })
    await s.mode({ delay: { summary: 4 } })
    await s.speak(3)
    await page.getByText("We couldn't keep the video of your last answer").waitFor()
    await s.scorecard()
    await page.getByText('Question 3: this video couldn’t be saved.').waitFor()
    // Discarding an interview takes its videos along.
    await page.goto(`${WEB}/dashboard`)
    await page.evaluate(() => 0)
    await s.setup()
    await s.speak(1)
    await s.question(2)
    await settled(2)
    await page.goto(`${WEB}/dashboard`)
    await page.locator('.db-resume').getByRole('button', { name: 'Discard' }).click()
    await page.locator('.db-resume').getByRole('button', { name: 'Discard' }).click()
    await settled(1)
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
    assert.equal(await s.page.locator('.sc-score .score-figure').textContent(), mean(scores))
    await s.page.locator('.sc-next').getByText('Question 3 scored 0 because it has no real answer.').waitFor()
    // The points shown for each question add up to what is missing from its score.
    for (const n of [1, 2]) {
      const question = s.page.locator(`#question-${n}`)
      const lost = (await question.locator('.ck-line span:not(.sr-only)').allTextContents()).map(t => Number(/−([\d.]+)/.exec(t)?.[1] || 0))
      assert.ok(Math.abs(10 - lost.reduce((a, b) => a + b, 0) - Number(scores[n - 1])) < 0.35, `points of question ${n}: ${lost} for ${scores[n - 1]}`)
      if (Number(scores[n - 1]) < 10) assert.match(await question.locator('.sc-cost').textContent(), /^Where the points went: .+ −\d/)
    }
    assert.equal(await s.page.locator('#question-3 .sc-cost').count(), 0)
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
    await s.mode({ fail: { evaluate: { times: 1, status: 429, retry_after: 3600 } } })
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    await s.button('Finish without it').click()
    await s.scorecard()
    const scores = await s.scores()
    assert.equal(scores[0], '–')
    assert.equal(await s.page.locator('.sc-score .score-figure').textContent(), mean(scores.slice(1)))
    assert.equal((await s.history('u1'))[0].results[0].final_score, null)
  },
  'failed save keeps the results and retries once': async (s) => {
    await s.mode({ fail: { save: 1 } })
    const before = (await s.history('u1')).length
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    await s.button('Try saving again').dblclick()
    await s.scorecard()
    assert.equal((await s.history('u1')).length, before + 1)
  },
  'oldest scorecard opens and can be retried': async (s) => {
    const old = (await s.history('u1')).at(-1)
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
    const before = (await s.history('u1')).length
    await s.setup()
    for (const n of [1, 2]) await s.type(n)
    await s.mode({ delay: { summary: 4 } })
    await s.type(3)
    await page.getByText('Writing your summary.').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.signInAsU2()
    await page.waitForTimeout(4500) // the summary has arrived by now
    assert.equal((await s.history('u2')).length, 0, "u1's interview was saved to u2's account")
    assert.equal((await s.history('u1')).length, before)
    // u1 comes back and finishes it.
    await s.mode({ delay: { summary: 0 } })
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
    await page.goto(`${WEB}/dashboard`)
    await page.getByRole('link', { name: 'Continue' }).click()
    await s.scorecard()
    assert.equal((await s.history('u1')).length, before + 1)
  },
  'save reply lost, then retried: one row, one summary': async (s) => {
    const before = (await s.history('u1')).length
    let summaries = 0
    s.page.on('request', r => { if (r.url().endsWith('/evaluate/summary') && r.method() === 'POST') summaries++ })
    await s.context.route('**/interview/save', async r => { await r.fetch({ url: r.request().url().replace(API, s.api) }); await r.abort() }) // stored, but the browser never hears it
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
    assert.equal((await s.history('u1')).length, before + 1)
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
  'follow-up answered by typing, then by voice': async (s) => {
    const { page } = s
    await s.mode({ follow_up: 'always' })
    const sent = []
    page.on('request', r => { if (r.url().endsWith('/evaluate') && r.method() === 'POST') sent.push(r.postDataJSON()) })
    await s.setup()
    await s.type(1)
    await s.followUp(1)
    const quote = (await page.locator('.rm-said q').textContent()).trim()
    assert.ok(ANSWER.includes(quote), `the quote is in the answer: ${quote}`)
    await page.waitForTimeout(500)
    assert.equal(sent.length, 0, 'the first answer waits for its follow-up')
    await s.button('Type instead').click()
    await page.fill('textarea', 'I measured it with the browser tools before and after.')
    await s.button('Submit answer').dblclick()
    await s.speak(2)
    await s.followUp(2)
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    await page.goBack() // asks first, like any other recording
    await s.button('Stay here').click()
    await page.waitForTimeout(1000)
    await s.button('Done answering').click()
    await page.getByText('Question 3 of 3').waitFor()
    assert.equal((await s.answers()).length, 2, 'nothing was skipped by the double click')
    await s.type(3)
    await s.followUp(3) // the last question can have one too
    await s.button('Skip follow-up').click()
    await s.scorecard()
    const { results } = (await s.history('u1'))[0]
    assert.equal(results[0].follow_up.answer, 'I measured it with the browser tools before and after.')
    assert.ok(results[1].follow_up.answer, 'the spoken follow-up was saved')
    assert.equal(results[2].follow_up.answer, '')
    assert.deepEqual(sent.map(b => !!b.follow_up), [true, true, false])
  },
  'follow-ups: three at most, none for a skipped or closing question': async (s) => {
    await s.mode({ follow_up: 'always' })
    await s.setup({ count: 7 })
    await s.question(1)
    await s.button('Skip question').click()
    for (const n of [2, 3, 4]) {
      await s.type(n)
      await s.followUp(n)
      await s.button('Skip follow-up').click()
    }
    for (const n of [5, 6, 7]) await s.type(n)
    await s.scorecard()
    const { questions, results } = (await s.history('u1'))[0]
    assert.equal(questions[6].type, 'closing')
    assert.deepEqual(results.map(r => !!r.follow_up), [false, true, true, true, false, false, false])
  },
  'follow-up is not asked for a closing question': async (s) => {
    await s.mode({ follow_up: 'always' })
    await s.setup({ count: 7 })
    for (const n of [1, 2, 3, 4, 5]) {
      await s.question(n)
      await s.button('Skip question').click()
    }
    await s.type(6)
    await s.followUp(6)
    await s.button('Skip follow-up').click()
    await s.type(7)
    await s.scorecard()
    const { questions, results } = (await s.history('u1'))[0]
    assert.equal(questions[6].type, 'closing')
    assert.equal(results[6].follow_up, undefined)
  },
  'follow-up survives a refresh and can be skipped': async (s) => {
    const { page } = s
    await s.mode({ follow_up: 'always', delay: { followup: 3 } })
    await s.setup()
    await s.type(1)
    await page.getByText('Reading your answer').waitFor()
    await page.reload() // while the interviewer is reading: asked once more
    await s.followUp(1)
    await s.button('Type instead').click()
    await page.fill('textarea', 'It was slow because')
    await page.reload()
    await s.followUp(1)
    assert.equal(await page.locator('textarea').inputValue(), 'It was slow because')
    await s.button('Skip follow-up').click() // text is never thrown away without asking
    await s.button('Keep my answer').click()
    assert.equal(await page.locator('textarea').inputValue(), 'It was slow because')
    await page.fill('textarea', '')
    await s.button('Skip follow-up').dblclick()
    await s.question(2)
    await s.mode({ follow_up: 'never', delay: { followup: 0 } })
    await page.waitForTimeout(600)
    assert.equal((await s.answers()).length, 1, 'one double click skips one thing')
    await s.type(2)
    await s.type(3)
    await s.scorecard()
    const { results } = (await s.history('u1'))[0]
    assert.equal(results.length, 3)
    assert.equal(results[0].follow_up.answer, '')
    assert.equal(results[0].answer, ANSWER)
  },
  'follow-up slow or failing never holds the interview': async (s) => {
    const { page } = s
    await s.context.route('**/follow-up', r => (r.request().method() === 'POST' ? r.fulfill({ status: 503, json: { detail: 'Busy' }, headers: { 'access-control-allow-origin': '*' } }) : r.fallback()))
    await s.setup()
    await s.type(1)
    await s.question(2)
    await s.context.unroute('**/follow-up')
    await s.context.route('**/follow-up', () => {}) // no reply at all
    await s.type(2)
    await page.getByText('Reading your answer').waitFor()
    const from = Date.now()
    await s.question(3)
    assert.ok(Date.now() - from < 14000, 'moves on by itself')
    await s.type(3)
    await s.scorecard()
    assert.equal((await s.scores()).length, 3)
  },
  'hints in practice mode are counted': async (s) => {
    const { page } = s
    await s.setup()
    await s.button('Need a hint?').dblclick()
    assert.equal(await page.locator('.rm-hints > ol > li').count(), 1, 'one at a time')
    await s.button('Another hint').click()
    await page.reload()
    await s.question(1)
    assert.equal(await page.locator('.rm-hints > ol > li').count(), 2, 'a refresh keeps them')
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    assert.ok(await page.locator('.rm-hints > ol > li').first().isVisible(), 'readable while speaking')
    await page.waitForTimeout(1000)
    await s.button('Done answering').click()
    await s.type(2)
    await s.type(3)
    await s.scorecard()
    const { results } = (await s.history('u1'))[0]
    assert.deepEqual(results.map(r => r.hints_used), [2, 0, 0])
    assert.equal(results[0].session.support, 'practice')
  },
  'interview mode has no hints and no reasons': async (s) => {
    const { page } = s
    await s.setup({ support: 'Interview' })
    for (const n of [1, 2, 3]) {
      await s.question(n)
      assert.equal(await s.button('Need a hint?').count(), 0)
      assert.equal(await page.getByText('Why this question?').count(), 0)
      await s.type(n)
    }
    await s.scorecard()
    const { results } = (await s.history('u1'))[0]
    assert.equal(results[0].hints_used, undefined)
    assert.equal(results[0].session.support, 'interview')
  },
  'backend from before follow-ups': async (s) => {
    let asked = 0
    await s.context.route(url => url.href.startsWith(API), async (r) => {
      if (r.request().url().endsWith('/follow-up') && r.request().method() === 'POST') asked++
      await r.fulfill({ response: await r.fetch({ url: r.request().url().replace(API, OLD_API) }) })
    })
    await s.setup()
    for (const n of [1, 2, 3]) await s.type(n)
    await s.scorecard()
    assert.equal((await s.scores()).length, 3)
    assert.equal(asked, 1, 'asks once, then knows')
  },
  'users switch during a follow-up': async (s) => {
    const { page } = s
    await s.mode({ follow_up: 'always', delay: { followup: 4 } })
    await s.setup()
    await s.type(1)
    await page.getByText('Reading your answer').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.signInAsU2()
    await page.waitForTimeout(4500) // the follow-up has arrived by now
    await page.goto(`${WEB}/interview`)
    await page.getByText('No interview is open').waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('mockup:interview:u2')), null)
    assert.equal((await s.answers())[0].text, ANSWER, "u1's answer is kept for u1")
  },
  'small phone: the box stays above the buttons while typing': async (s) => {
    const { page } = s
    // How much of the box is not behind the buttons, and whether the page scrolled away from the question.
    const seen = () => page.evaluate(() => {
      const box = (document.querySelector('.rm textarea') || document.querySelector('.rm-sheet')).getBoundingClientRect()
      return Math.min(box.bottom, document.querySelector('.rm-dock').getBoundingClientRect().top) - Math.max(0, box.top)
    })
    const LONG = `Explain how you would ${'move a payment service to a new database without stopping it, '.repeat(4)}and how you would undo it?`
    await s.context.route('**/questions/generate', async (r) => {
      if (r.request().method() !== 'POST') return r.fallback()
      const response = await r.fetch({ url: r.request().url().replace(API, s.api) })
      const data = await response.json()
      data.questions[1].question = LONG
      return r.fulfill({ response, json: data })
    })
    await s.context.route('**/follow-up', r => (r.request().method() === 'POST'
      ? r.fulfill({ json: { follow_up: { question: `You said "${ANSWER}" What did you do yourself, and how did it turn out?`, quote: ANSWER } }, headers: { 'access-control-allow-origin': '*' } })
      : r.fallback()))
    await page.setViewportSize({ width: 360, height: 640 })
    const typing = async (what) => {
      await s.button('Type instead').click()
      await page.waitForTimeout(100)
      assert.ok(await seen() >= 120, `${what}: ${await seen()} px of the box at 640`)
      await page.setViewportSize({ width: 360, height: 380 }) // the keyboard opens
      await page.waitForTimeout(100)
      await page.keyboard.type('We measured it before and after. '.repeat(8))
      // The box scrolls to its last line by itself, so all of it must be in view.
      const height = await page.locator('.rm textarea').evaluate(e => e.getBoundingClientRect().height)
      assert.ok(height >= 72 && await seen() >= height - 1, `${what}: ${await seen()} of ${height} px at 380`)
      await page.setViewportSize({ width: 360, height: 640 })
    }
    const recording = async (what) => {
      await page.fill('textarea', '')
      await s.button('Answer by voice').click()
      await s.button('Done answering').waitFor()
      assert.ok(await seen() >= 60, `${what}, recording: ${await seen()} px of the sheet`)
      await page.waitForTimeout(800)
      await s.button('Done answering').click()
    }
    await s.setup()
    await typing('short question')
    await s.button('Submit answer').click()
    await s.followUp(1)
    await page.getByText('costs nothing').waitFor()
    await typing('follow-up')
    await recording('follow-up')
    await s.question(2)
    for (const name of ['Need a hint?', 'Another hint', 'Another hint']) await s.button(name).click()
    assert.match(await page.evaluate(() => document.activeElement.innerText), /^Points a strong answer has/, 'focus is on the last hint')
    await typing('long question with hints')
    await s.button('Show hints').click()
    await page.getByText('Points a strong answer has').waitFor()
    await page.locator('.rm textarea').click()
    assert.ok(await seen() >= 120, 'the hints fold away again')
    await recording('long question with hints')
    await s.followUp(2)
    await page.reload()
    await page.getByText('Picked up where you left off').waitFor()
    assert.equal(await page.evaluate(() => scrollY), 0)
  },
  'a failed upload is shown, and Start mentions it once': async (s) => {
    const { page } = s
    let sent = null
    page.on('request', r => { if (r.url().endsWith('/questions/generate') && r.method() === 'POST') sent = r.postDataJSON() })
    await s.mode({ delay: { resume: 1.5 }, fail: { resume: 1 } })
    await page.goto(`${WEB}/setup`)
    await page.fill('#jd', JD)
    const section = page.locator('summary', { hasText: 'Your resume' })
    await section.click()
    await page.locator('input[type=file]').setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    await section.click() // closed while it is read
    const problem = page.locator('.su-extra .notice-bad')
    await problem.waitFor()
    await page.waitForTimeout(300)
    const box = await problem.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= 800, 'the error is on screen')
    await s.button('Start interview').click()
    await page.getByText("We couldn't use your resume PDF").waitFor()
    assert.equal(sent, null)
    await s.button('Start interview').click()
    await s.question(1)
    assert.equal(sent.resume, undefined)
  },
  'resume removed or changed in another tab is not sent from this one': async (s) => {
    const { page } = s
    const sent = []
    page.on('request', r => { if (r.url().endsWith('/questions/generate') && r.method() === 'POST') sent.push(r.postDataJSON().resume) })
    await page.goto(`${WEB}/setup`)
    await page.fill('#jd', JD)
    await page.locator('summary', { hasText: 'Your resume' }).click()
    await page.fill('#resume', 'Built a hostel app in Python for 300 students last year')
    const other = await s.context.newPage()
    await other.goto(`${WEB}/setup`)
    await other.locator('summary', { hasText: 'Your resume' }).click()
    await other.fill('#resume', 'Wrote a library app in Java for 90 students')
    await page.waitForFunction(() => document.querySelector('#resume').value.startsWith('Wrote a library'))
    await other.getByRole('button', { name: 'Remove' }).click()
    await s.button('Start interview').click()
    await s.question(1)
    assert.deepEqual(sent, [undefined])
  },
  'a second tab does not stop a recording in the first': async (s) => {
    const { page } = s
    await s.setup()
    await s.type(1)
    await s.question(2)
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    let writes = 0
    await page.exposeFunction('countWrite', () => { writes++ })
    await page.evaluate(() => window.addEventListener('storage', e => { if (e.key?.startsWith('mockup:interview:')) window.countWrite() }))
    const other = await s.context.newPage()
    const busy = other.getByText('You are giving an answer in another tab')
    await other.goto(`${WEB}/interview`)
    await busy.waitFor()
    await other.getByRole('button', { name: 'Continue in this tab' }).click()
    await other.getByText('still taking your answer').waitFor()
    await other.waitForTimeout(800)
    assert.ok(writes <= 2, `the tabs do not fight: ${writes} writes`)
    // Starting something new over there does not end it either.
    await other.goto(`${WEB}/setup`)
    await other.getByRole('button', { name: 'Start new' }).click()
    await other.fill('#jd', JD)
    await other.getByRole('button', { name: 'Start interview' }).click()
    await busy.waitFor()
    // A failed transcription keeps the recording, and the interview, here.
    await s.mode({ fail: { transcribe: 1 } })
    await s.button('Done answering').click()
    await s.button('Try again').waitFor()
    await other.reload()
    await busy.waitFor()
    await s.button('Try again').click()
    await s.question(3)
    const before = await s.answers()
    assert.equal(before.length, 2)
    assert.ok(before[1].text.length > 20 && !before[1].typed, 'the recorded answer is there')
    await other.getByText('open in another tab').waitFor() // free to move now
    await other.getByRole('button', { name: 'Continue in this tab' }).click()
    await other.getByText('Question 3 of 3').waitFor()
    await page.getByText('open in another tab').waitFor()
    assert.deepEqual((await s.answers()).map(a => a.text), before.map(a => a.text))
    // Closed in the middle of a recording: the other tab can go on.
    await other.getByRole('button', { name: 'Start answering' }).click()
    await other.getByRole('button', { name: 'Done answering' }).waitFor()
    await page.getByText('You are giving an answer in another tab').waitFor()
    await other.close()
    await s.button('Continue in this tab').click()
    await s.type(3)
    await s.scorecard()
    assert.equal((await s.scores()).length, 3)
  },
  'a tab that slept does not overwrite the other one': async (s) => {
    const { page } = s
    // Asleep: it hears nothing from the other tab. Added first, so it can stop the app's own listener.
    await page.addInitScript(() => window.addEventListener('storage', e => { if (window.asleep) e.stopImmediatePropagation() }, true))
    await s.setup()
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    await page.evaluate(() => { window.asleep = true })
    const raw = await page.evaluate(() => JSON.parse(localStorage.getItem('mockup:interview:u1')))
    assert.ok(raw.busy, 'other tabs can see that an answer is being given')
    const other = await s.context.newPage()
    await other.goto(`${WEB}/login`)
    await other.evaluate(([value, text]) => {
      const answer = { index: 0, text, duration: null, typed: true, state: 'pending', result: null }
      localStorage.setItem('mockup:interview:u1', JSON.stringify({ ...value, busy: undefined, page: 'other', answers: [answer], currentQ: 1 }))
    }, [raw, 'Saved in the other tab'])
    await page.waitForTimeout(800)
    await s.button('Done answering').click()
    await page.getByText('open in another tab').waitFor()
    assert.equal((await s.answers())[0].text, 'Saved in the other tab')
  },
  'retry of a company question says facts are not checked': async (s) => {
    const { page } = s
    await page.goto(`${WEB}/setup`)
    await page.fill('#jd', JD)
    await page.locator('#count').fill('3')
    await page.getByText('up to 3 short follow-up').waitFor()
    await page.locator('summary', { hasText: 'The company' }).click()
    await page.fill('#company', 'Zoho')
    await page.fill('#about', 'Zoho was founded in 1996. It makes business software.')
    await s.button('Start interview').click()
    for (const n of [1, 2, 3]) await s.type(n, 'I know that Zoho makes business software and it was founded in 1996 I think.')
    await s.scorecard()
    await page.getByText('A retry can’t check your facts').waitFor()
  },
  'redo by typing, then by voice: stored beside the first answer': async (s) => {
    const { page } = s
    await s.mode({ follow_up: 'always' })
    let extras = 0
    page.on('request', r => { if (/\/(follow-up|evaluate\/summary)$/.test(r.url()) && r.method() === 'POST') extras++ })
    const before = await s.redo(3) // this one was skipped the first time
    await s.inRedo()
    assert.equal(await page.getByText(/Question \d of/).count(), 0)
    await page.locator('.rm-last', { hasText: '0.0 out of 10' }).waitFor()
    await s.typeRedo()
    await s.scorecard()
    await page.waitForFunction(() => document.activeElement?.id === 'question-3')
    await s.redoButton(3).click()
    await s.inRedo()
    await s.button('Start answering').click()
    await s.button('Done answering').waitFor()
    assert.ok(await page.locator('.rm-last').isVisible(), 'readable while speaking')
    await page.waitForTimeout(1200)
    await s.button('Done answering').click()
    await s.scorecard()
    const rows = await s.history('u1')
    const after = rows.find(r => r.id === before.id)
    assert.equal(after.results[2].redos.length, 2)
    assert.equal(after.results[2].redos[0].answer, ANSWER)
    assert.equal(after.results[2].redos[1].delivery.typed, false)
    assert.deepEqual({ ...after.results[2], redos: 0 }, { ...before.results[2], redos: 0 }, 'the first answer is as it was')
    assert.equal(after.overall_score, before.overall_score)
    assert.equal(rows.length, 3, 'no interview of its own')
    assert.equal(extras, 0, 'no follow-up and no summary')
    assert.equal(await s.stored(), null)
  },
  'refresh in a redo keeps it a redo; a broken one is never saved': async (s) => {
    const { page } = s
    const { id } = await s.redo(1)
    await s.inRedo()
    await s.button('Type instead').click()
    await page.fill('textarea', 'Half a new answer')
    await page.reload()
    await s.inRedo()
    assert.equal(await page.locator('textarea').inputValue(), 'Half a new answer')
    await page.locator('.rm-last').waitFor({ state: 'attached' })
    await page.getByRole('link', { name: 'Leave' }).click() // the draft stays
    await page.waitForURL(`**/scorecard/${id}`)
    assert.equal((await s.stored()).draft, 'Half a new answer')
    await page.goto(`${WEB}/interview`)
    await s.button('Cancel redo').click()
    await s.button('Keep my answer').click()
    await s.button('Cancel redo').click()
    await s.button('Delete and go back').click()
    await page.waitForURL(`**/scorecard/${id}`)
    assert.equal(await s.stored(), null)
    // Only opened, then left: nothing to continue.
    await s.redo(1)
    await s.inRedo()
    await page.getByRole('link', { name: 'Leave' }).click()
    await page.waitForURL(`**/scorecard/${id}`)
    assert.equal(await s.stored(), null)
    let saves = 0
    page.on('request', r => { if (/\/(save|redo)$/.test(r.url()) && r.method() === 'POST') saves++ })
    await s.redo(1)
    await s.inRedo()
    await page.goto(`${WEB}/favicon.svg`) // the app must not be running, or it can save over this
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('mockup:interview:u1'))
      const answer = { index: 0, text: 'My answer', state: 'scored', result: { final_score: 5, status: 'answered' } }
      localStorage.setItem('mockup:interview:u1', JSON.stringify({ ...raw, answers: [answer], redo: { ...raw.redo, interview_id: null } }))
    })
    await page.goto(`${WEB}/interview`)
    await page.getByText('No interview is open').waitFor()
    assert.equal(saves, 0)
    assert.equal((await s.history('u1')).length, 3)
  },
  'redo: failed save and lost reply store it once': async (s) => {
    const { page } = s
    await s.mode({ fail: { redo: 1 } })
    const { id } = await s.redo(1)
    await s.typeRedo()
    const retry = s.button('Try saving again')
    await retry.waitFor()
    await s.button('View it anyway').click()
    await s.scorecard()
    assert.ok((await s.stored()).redo, 'it can still be saved later')
    await s.context.route('**/interview/*/redo', async (r) => { // stored, but the browser never hears it
      if (r.request().method() !== 'POST') return r.fallback()
      await r.fetch({ url: r.request().url().replace(API, s.api) })
      return r.abort()
    })
    await page.goto(`${WEB}/interview`) // tries by itself
    await retry.waitFor()
    await page.reload()
    await retry.waitFor()
    await s.context.unroute('**/interview/*/redo')
    await retry.dblclick()
    await page.waitForURL(`**/scorecard/${id}`)
    await s.scorecard()
    assert.equal((await s.history('u1'))[0].results[0].redos.length, 1)
    assert.equal(await s.stored(), null)
  },
  'redo that could not be scored is not stored': async (s) => {
    const { page } = s
    await s.mode({ fail: { evaluate: { times: 1, status: 429, retry_after: 3600 } } })
    const { id } = await s.redo(1)
    await s.typeRedo()
    await page.getByText("We couldn't score your answer").waitFor()
    await page.getByRole('link', { name: 'Back to the scorecard' }).click()
    await page.waitForURL(`**/scorecard/${id}`)
    assert.equal((await s.stored()).answers[0].text, ANSWER)
    assert.equal((await s.history('u1'))[0].results[0].redos, undefined)
    await page.goto(`${WEB}/interview`)
    await s.button('Try again').first().click()
    await s.scorecard()
    assert.equal((await s.history('u1'))[0].results[0].redos.length, 1)
  },
  'a fourth redo is refused, but the result is shown': async (s) => {
    const { page } = s
    const { id, results } = await s.redo(1)
    await s.inRedo()
    for (const client_id of ['a', 'b', 'c']) { // three from another device meanwhile
      await fetch(`${s.api}/interview/${id}/redo`, {
        method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer test-token-u1' },
        body: JSON.stringify({ index: 0, client_id, result: results[0] }),
      })
    }
    assert.equal((await s.history('u1'))[0].results[0].redos.length, 3)
    await s.typeRedo()
    await page.getByText("We couldn't store this redo").waitFor()
    assert.equal(await s.button('Try saving again').count(), 0)
    await s.button('View it anyway').click()
    await s.scorecard()
    assert.equal(await s.stored(), null)
    assert.equal((await s.history('u1'))[0].results[0].redos.length, 3)
  },
  'redo without the update rule: shown, and said not to be stored': async (s) => {
    await s.mode({ updates: false })
    const { id } = await s.redo(1)
    await s.typeRedo()
    await s.page.waitForURL(`**/scorecard/${id}`)
    await s.page.locator('#question-1').getByText('couldn’t be stored').waitFor()
    assert.equal((await s.history('u1'))[0].results[0].redos, undefined)
    assert.equal(await s.stored(), null)
  },
  'redo with a backend from before redos': async (s) => {
    await s.mode({ old: '3.1' })
    const { id } = await s.redo(1)
    await s.typeRedo()
    await s.page.waitForURL(`**/scorecard/${id}`)
    await s.page.locator('#question-1').getByText('couldn’t be stored').waitFor()
    assert.equal(await s.stored(), null)
  },
  'redo left while it is marked: the scorecard shows it by itself once stored': async (s) => {
    const { page } = s
    const note = page.locator('#question-1 .rn')
    const gate = await s.hold('**/evaluate')
    const { id } = await s.redo(1)
    await s.typeRedo()
    await page.getByText('Marking your answer').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.scorecard()
    await note.getByText('is being marked').waitFor()
    assert.equal(await s.redoButton(1).count(), 0, 'not a second one at the same time')
    const other = page.locator('#question-4').getByRole('button', { name: 'See marked answer' })
    await other.focus()
    await other.evaluate(e => e.scrollIntoView({ block: 'center' }))
    const top = () => other.evaluate(e => Math.round(e.getBoundingClientRect().top))
    const before = await top()
    const storing = await s.hold('**/interview/*/redo')
    await gate.open()
    await note.getByText('being stored now').waitFor()
    await storing.open()
    await note.getByText('marked and stored').waitFor()
    await page.locator('#question-1 .at-change').waitFor()
    assert.ok(await other.evaluate(e => e === document.activeElement), 'the focus stayed')
    assert.ok(Math.abs(await top() - before) <= 2, `the page did not jump: ${before} to ${await top()}`)
    const redos = async () => (await s.history('u1')).find(r => r.id === id).results[0].redos?.length
    assert.equal(await redos(), 1)
    assert.equal(await s.stored(), null)
    // A refresh in the middle, on the scorecard: this tab goes on with it.
    const again = await s.hold('**/evaluate')
    await s.redoButton(1).click()
    await s.typeRedo()
    await page.getByText('Marking your answer').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await note.getByText('is being marked').waitFor()
    await page.reload()
    await note.getByText('is being marked').waitFor()
    await again.open()
    await note.getByText('marked and stored').waitFor()
    assert.equal(await redos(), 2)
    // Seen on the dashboard too.
    const last = await s.hold('**/evaluate')
    await s.redoButton(1).click()
    await s.typeRedo()
    await page.getByText('Marking your answer').waitFor()
    await page.getByRole('link', { name: 'MockUp home' }).click()
    await page.getByText('being marked now').waitFor()
    await page.locator('.db-list a').first().waitFor() // loaded before the redo was stored
    await last.open()
    await page.getByRole('heading', { name: 'Your redo is marked' }).waitFor()
    await page.locator('.db-list a').first().click()
    await page.locator('#question-1').getByText('last of 3 redos').waitFor()
  },
  'redo without a connection is stored when it is back, without its page': async (s) => {
    const { page } = s
    const { id } = await s.redo(1)
    await s.inRedo()
    await s.button('Type instead').click()
    await page.fill('textarea', ANSWER)
    const gate = await s.hold('**/interview/*/redo')
    await s.button('Submit answer').click()
    await page.getByText('Storing it with your interview.').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.scorecard()
    await s.context.setOffline(true)
    await gate.fail()
    const note = page.locator('#question-1 .rn')
    await note.getByText('waiting for a connection').waitFor()
    await page.locator('#question-1 .at-change').waitFor() // the result is there already
    await s.context.setOffline(false)
    await note.getByText('marked and stored').waitFor()
    assert.equal((await s.history('u1')).find(r => r.id === id).results[0].redos.length, 1)
  },
  'redo of an interview that is gone can still be read': async (s) => {
    const { page } = s
    const { id } = await s.redo(1)
    await s.inRedo()
    const cors = { 'access-control-allow-origin': '*' }
    await s.context.route(`**/interview/${id}**`, r => (r.request().method() === 'OPTIONS' ? r.fallback() : r.fulfill({ status: 404, json: { detail: "We couldn't find this interview." }, headers: cors })))
    await s.context.route('**/interview/history/**', r => (r.request().method() === 'OPTIONS' ? r.fallback() : r.fulfill({ json: { history: [] }, headers: cors })))
    await s.typeRedo()
    await page.getByText("We couldn't store this redo").waitFor()
    await s.button('View it anyway').click()
    const seen = async () => {
      await page.getByRole('heading', { name: 'This interview is gone' }).waitFor()
      assert.ok((await page.locator('.ma .words').innerText()).includes('In my college project'), 'the answer')
      assert.match(await page.locator('.sc-q .score-figure').first().innerText(), /\d\.\d/)
      await page.getByRole('heading', { name: 'What to fix' }).waitFor()
    }
    await seen()
    await page.reload()
    await seen()
    await page.getByRole('link', { name: 'Go to dashboard' }).click()
    await page.getByText('no longer on your account').waitFor()
    assert.equal(await page.getByRole('link', { name: 'Continue' }).count(), 0)
    await page.getByRole('link', { name: 'See your redo' }).click()
    await seen()
    await page.getByRole('link', { name: 'Go to dashboard' }).click()
    await s.button('Discard').click()
    await s.button('Discard').click()
    await page.getByText('No interviews yet').waitFor()
    assert.equal(await page.getByText('Your redo is still').count(), 0)
  },
  'a mark is questioned: raised, kept, and found again': async (s) => {
    const { page } = s
    const { id } = (await s.history('u1'))[0]
    const q = page.locator('#question-4')
    const items = q.locator('.ck > li')
    const ask = async (label) => {
      const item = items.filter({ hasText: label })
      await item.getByRole('button', { name: 'Question this mark' }).click()
      await item.getByText('never down').waitFor()
      await item.locator('.rv-pieces button').nth(1).click()
      const gate = await s.hold('**/interview/*/review')
      await item.getByRole('button', { name: 'Send' }).focus()
      await page.keyboard.press('Enter')
      const sending = item.getByRole('button', { name: 'Checking' })
      await sending.waitFor()
      assert.ok(await sending.evaluate(e => e === document.activeElement), 'the focus stays on the button')
      return { item, gate }
    }
    await page.goto(`${WEB}/scorecard/${id}`)
    await s.scorecard()
    await q.getByRole('button', { name: 'Think a mark is unfair?' }).click()
    await q.locator('details[open] .ck').waitFor()
    assert.match(await page.evaluate(() => document.activeElement.innerText), /^Checklist/)
    const labels = await items.filter({ has: page.locator('.rv-open') }).locator('.ck-line b').allInnerTexts()
    assert.ok(labels.length >= 2, `two marks to question: ${labels}`)
    const before = await q.locator('.sc-q-head .score-figure').innerText()
    // An error keeps the choice and the focus.
    const first = await ask(labels[0])
    await first.gate.fail()
    await first.item.getByRole('alert').getByText(/reach the server/).waitFor()
    assert.match(await page.evaluate(() => document.activeElement.innerText), /^Send/)
    await s.mode({ review: 'raise' })
    await page.keyboard.press('Enter')
    await first.item.getByText('Mark raised').waitFor()
    assert.ok(Number(await q.locator('.sc-q-head .score-figure').innerText()) > Number(before), 'the score went up')
    await s.mode({ review: 'keep' })
    const second = await ask(labels[1])
    await second.gate.open()
    await second.item.getByText('It stays the same').waitFor()
    assert.equal(await q.getByText('already questioned').count(), 0)
    const { overall_score } = (await s.history('u1')).find(r => r.id === id)
    assert.equal(await page.locator('.sc-score .score-figure').innerText(), overall_score.toFixed(1))
    await page.reload()
    await s.scorecard()
    await q.getByRole('button', { name: 'See marked answer' }).click()
    await q.getByText('Mark raised').waitFor() // the checklist is open by itself
    await q.getByText('It stays the same').waitFor()
  },
  'a quote in the checklist lights up its words in the answer': async (s) => {
    const { page } = s
    const { id } = (await s.history('u1'))[0]
    const q = page.locator('#question-4')
    await page.goto(`${WEB}/scorecard/${id}`)
    await s.scorecard()
    await q.getByRole('button', { name: 'See marked answer' }).click()
    const quote = q.locator('.ck-quote', { hasText: 'We made an app for our college fest' }).first()
    await quote.click()
    assert.deepEqual(await q.locator('.words mark').allInnerTexts(), ['We made an app for our college fest'])
    assert.ok(await q.locator('.words mark').isVisible())
    await quote.click() // off again: the marker's own notes are back
    assert.equal(await quote.getAttribute('aria-pressed'), 'false')
    assert.equal(await q.locator('.words .lit').count(), 0)
    assert.ok(await q.locator('.words mark').count())
  },
  'two tabs question the same mark: the second sees the first decision': async (s) => {
    const { page } = s
    await s.mode({ review: 'keep' })
    const { id } = (await s.history('u1'))[0]
    const other = await s.context.newPage()
    for (const p of [page, other]) {
      await p.goto(`${WEB}/scorecard/${id}`)
      await p.locator('#question-4').getByRole('button', { name: 'Think a mark is unfair?' }).click()
      await p.locator('#question-4 .rv-open').first().click()
    }
    const form = (p) => p.locator('#question-4 .ck > li', { has: p.locator('.rv-form:not([hidden])') })
    const words = await form(page).locator('.rv-pieces button').allInnerTexts()
    await form(page).locator('.rv-pieces button').nth(0).click()
    await form(page).getByRole('button', { name: 'Send' }).click()
    await page.locator('#question-4 .rv-reply').getByText('It stays the same').waitFor()
    await form(other).locator('.rv-pieces button').nth(2).click()
    await form(other).getByRole('button', { name: 'Send' }).click()
    const reply = other.locator('#question-4 .rv-reply')
    await reply.getByText('already questioned this mark').waitFor()
    const text = await reply.innerText()
    assert.ok(text.includes(words[0].replace(/[.!?]$/, '')) && !text.includes(words[2].replace(/[.!?]$/, '')), text)
    assert.equal((await s.history('u1'))[0].results[3].reviews.length, 1)
  },
  'a redo that is not stored is not dropped by the next one without asking': async (s) => {
    const { page } = s
    const dialog = page.getByRole('dialog')
    await s.mode({ updates: false })
    const { id } = await s.redo(1)
    await s.typeRedo()
    await page.waitForURL(`**/scorecard/${id}`)
    await page.locator('#question-1 .at-change').waitFor()
    await s.redoButton(4).click()
    await dialog.waitFor()
    await s.button('Stay here').click()
    await dialog.waitFor({ state: 'detached' })
    assert.ok(await page.locator('#question-1 .at-change').isVisible())
    // Back first goes to this scorecard as it was before the redo: the redo is still shown.
    await page.goBack()
    await page.waitForTimeout(300)
    assert.ok(await page.locator('#question-1 .at-change').isVisible())
    // Every way out asks, not only the buttons.
    for (const link of ['.topbar .logo', '.topbar-actions a', 'main a[href="/setup"]']) {
      await page.locator(link).first().click()
      await dialog.waitFor()
      await s.button('Stay here').click()
      await dialog.waitFor({ state: 'detached' })
      assert.ok(page.url().includes(`/scorecard/${id}`))
    }
    await s.redoButton(4).click()
    await s.button('Go on without it').click()
    await s.inRedo()
    // Left while it was stored: it is still there, and is not offered as an empty redo.
    const gate = await s.hold('**/interview/*/redo')
    await s.typeRedo()
    await page.getByText('Storing it with your interview.').waitFor()
    await page.getByRole('link', { name: 'Leave' }).click()
    await s.scorecard()
    await gate.open()
    await page.locator('#question-4 .rn').getByText('couldn’t be stored').waitFor()
    assert.ok((await s.stored()).redo)
    await s.redoButton(1).click()
    await page.getByText('You have an unfinished redo').waitFor()
    await s.button('Delete it and redo').click()
    await s.inRedo()
    await page.goto(`${WEB}/dashboard`) // nothing said or written
    await page.locator('.db-list a').first().waitFor()
    assert.equal(await page.getByText('Finish your redo').count(), 0)
  },
  'an unfinished interview is not lost to a redo, nor the reverse': async (s) => {
    const { page } = s
    await s.setup() // not answered yet, but prepared
    await s.question(1)
    const { id } = await s.redo(1)
    await page.getByText('You have an unfinished interview').waitFor()
    await page.getByRole('link', { name: 'Back to the scorecard' }).click()
    await page.waitForURL(`**/scorecard/${id}`)
    await s.redoButton(2).click()
    await s.button('Resume it').click()
    await s.type(1)
    await s.question(2)
    await s.redo(1)
    await page.getByText('1 of 3 questions answered').waitFor()
    await s.button('Delete it and redo').click()
    await s.inRedo()
    await s.button('Type instead').click()
    await page.fill('textarea', 'A started redo')
    await page.goto(`${WEB}/setup`)
    await page.getByText('You have an unfinished redo').waitFor()
    await s.redo(2)
    await page.getByText('You have an unfinished redo').waitFor()
    await s.button('Resume it').click()
    await s.inRedo()
    assert.equal(await page.locator('textarea').inputValue(), 'A started redo')
    assert.equal((await s.stored()).redo.index, 0)
  },
  'users switch while a redo is marked and stored': async (s) => {
    const { page } = s
    for (const name of ['evaluate', 'redo']) {
      await s.mode({ delay: { evaluate: 0, redo: 0, [name]: 4 } })
      const { id } = await s.redo(1)
      await s.typeRedo()
      await page.getByText(name === 'redo' ? 'Storing it with your interview.' : 'Marking your answer').waitFor()
      await page.getByRole('link', { name: 'MockUp home' }).click()
      await s.signInAsU2()
      await page.waitForTimeout(4500)
      assert.equal((await s.history('u2')).length, 0)
      await page.goto(`${WEB}/interview`)
      await page.getByText('No interview is open').waitFor()
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TOKEN_KEY, JSON.stringify(login('u1', 'asha@example.com'))])
      const count = () => s.history('u1').then(rows => (rows.find(r => r.id === id).results[0].redos || []).length)
      if (name === 'redo') { assert.equal(await count(), 2, 'sent before the switch, so it is stored'); continue }
      assert.equal(await count(), 0)
      await page.goto(`${WEB}/interview`) // u1 finds the answer again
      await s.scorecard()
      assert.equal(await count(), 1)
    }
  },
  'the natural voice reads, is fetched once, and the browser takes over when it fails': async (s) => {
    const { page } = s
    const asked = []
    page.on('request', r => { if (r.url().endsWith('/speak') && r.method() === 'POST') asked.push(r.postDataJSON().text) })
    // Headless Chromium has no voices of its own, so note what it is asked to say.
    await page.addInitScript(() => {
      window.said = []
      window.speechSynthesis.speak = (u) => { window.said.push(u.text); setTimeout(() => u.onstart?.(), 50); setTimeout(() => u.onend?.(), 700) }
    })
    const slow = await s.hold('**/speak')
    await s.setup()
    await page.getByText('Getting the voice ready').waitFor()
    await slow.open()
    await page.getByText('Reading the question aloud').waitFor()
    await page.getByText('Your turn').waitFor()
    assert.equal(asked[0], await page.locator('h1').innerText())
    await s.button('Replay').click()
    await page.getByText('Reading the question aloud').waitFor()
    assert.equal(asked.length, 1, 'a replay uses the same sound')
    await s.button('Stop reading').click()
    await page.getByText('Your turn').waitFor()
    await page.getByLabel("Interviewer's voice").selectOption('diana')
    await page.getByText('Reading the question aloud').waitFor()
    assert.equal(asked.length, 2)
    assert.equal(asked[1], asked[0], 'the same question in another voice')
    await s.button('Stop reading').click()
    asked.length = 1
    await s.button('Type instead').click() // the next question is fetched meanwhile
    await page.waitForFunction(() => document.querySelector('textarea'))
    for (let i = 0; i < 50 && asked.length < 2; i++) await page.waitForTimeout(50)
    assert.equal(asked.length, 2)
    await page.fill('textarea', ANSWER)
    await s.mode({ fail: { speak: { times: 9, status: 429, retry_after: 600 } } })
    await s.button('Submit answer').click()
    await s.question(2)
    await page.getByText('Reading the question aloud').waitFor()
    assert.deepEqual(await page.evaluate(() => window.said), [], 'still the natural voice')
    await s.type(2)
    await s.question(3)
    await page.getByText("Reading in your browser's voice").waitFor()
    await page.getByText('Your turn').waitFor()
    assert.ok((await page.evaluate(() => window.said)).length > 0, 'the browser read question 3')
    await page.getByText('voices aren\'t available right now').waitFor()
    assert.equal(await page.getByLabel("Interviewer's voice").count(), 0, 'no choice that changes nothing')
    const before = asked.length
    await s.button('Replay').click()
    await page.getByText('Your turn').waitFor()
    assert.equal(asked.length, before, 'the limit is respected')
  },
  'account: an email that already has one gets a link to set a password, not "check your email"': async (s) => {
    const { page } = s
    const calls = await signedOut(s, {
      signup: { id: 'u9', email: 'asha@example.com', aud: 'authenticated', app_metadata: {}, user_metadata: {}, identities: [] },
      recover: {},
    })
    await page.goto(`${WEB}/signup`)
    await page.fill('#email', 'asha@example.com')
    await page.fill('#password', 'secret1')
    await s.button('Create account').click()
    await page.getByRole('heading', { name: 'You already have an account' }).waitFor()
    assert.equal(await page.inputValue('#email'), 'asha@example.com', 'the email is kept')
    await s.button('Email me a link').click()
    await page.getByText('a link is on its way').waitFor()
    const sent = calls.find(c => c.path === 'recover')
    assert.equal(sent.body.email, 'asha@example.com')
    assert.equal(sent.redirect, `${WEB}/dashboard`)
  },
  'account: a new email is told to check its inbox': async (s) => {
    const { page } = s
    await signedOut(s, { signup: { id: 'u9', email: 'new@example.com', aud: 'authenticated', app_metadata: {}, user_metadata: {}, identities: [{ id: 'i1', provider: 'email' }] } })
    await page.goto(`${WEB}/signup`)
    await page.fill('#email', 'new@example.com')
    await page.fill('#password', 'secret1')
    await s.button('Create account').click()
    await page.getByRole('heading', { name: 'Check your email' }).waitFor()
  },
  'account: a wrong password offers a link, and a refused email says so': async (s) => {
    const { page } = s
    await signedOut(s, {
      token: { status: 400, error_code: 'invalid_credentials', message: 'Invalid login credentials' },
      recover: { status: 400, error_code: 'email_address_not_authorized', message: 'Email address not authorized' },
    })
    await page.setViewportSize({ width: 360, height: 640 })
    await page.fill('#email', 'asha@example.com')
    await page.fill('#password', 'secret1')
    await page.locator('form button').click()
    await page.getByText("That email and password don't match").waitFor()
    await s.button('Forgot your password, or never set one?').click()
    assert.equal(await page.inputValue('#email'), 'asha@example.com', 'the email is kept')
    await s.button('Email me a link').click()
    await page.getByText("We can't send email to this address yet").waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), 'fits a small phone')
  },
  'account: the emailed link opens the password page, wherever it lands': async (s) => {
    const { page } = s
    const user = login('u2', 'bala@example.com').user
    const calls = await signedOut(s, { user })
    const jwt = ['{"alg":"HS256","typ":"JWT"}', '{"sub":"u2","exp":4102444800}', 'x'].map(p => Buffer.from(p).toString('base64url')).join('.')
    const hash = `#access_token=${jwt}&expires_in=3600&expires_at=4102444800&refresh_token=x&token_type=bearer&type=recovery`
    for (const landing of ['/', '/dashboard']) {
      await page.goto('about:blank')
      await page.goto(`${WEB}${landing}${hash}`)
      await page.getByRole('heading', { name: 'Choose a password' }).waitFor()
      await page.fill('#password', 'secret2')
      await s.button('Save password').click()
      await page.getByRole('heading', { name: 'Password saved' }).waitFor()
    }
    const saved = calls.filter(c => c.path === 'user' && c.method === 'PUT').map(c => c.body.password)
    assert.deepEqual(saved, ['secret2', 'secret2'])
    await page.getByRole('link', { name: 'Go to your dashboard' }).click()
    await page.waitForURL('**/dashboard')
  },
  'account: an expired link says so and offers a new one': async (s) => {
    const { page } = s
    await signedOut(s, { recover: {} })
    await page.goto('about:blank')
    await page.goto(`${WEB}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`)
    await page.getByRole('heading', { name: 'This link no longer works' }).waitFor()
    await page.fill('#email', 'asha@example.com')
    await s.button('Email me a link').click()
    await page.getByText('a link is on its way').waitFor()
  },
  'login expired in the room: signing in again removes the resume, not the answers': async (s) => {
    const { page } = s
    await s.setup()
    await page.evaluate(() => localStorage.setItem('mockup:resume:u1', '{"text":"my resume"}'))
    await s.mode({ expired: ['u1'] })
    await s.type(1)
    await s.button('Sign in again').click()
    await page.waitForURL('**/login')
    assert.equal(await page.evaluate(() => localStorage.getItem('mockup:resume:u1')), null)
    assert.equal((await s.answers())[0].text, ANSWER)
  },
}

;(async () => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const backend = (url, ...more) => up(`${url}/`, start(python, [path.join(FRONTEND, '../backend/tests/fake_server.py'), '--port', new URL(url).port, ...more], { PYTHONDONTWRITEBYTECODE: '1' }))
  const web = start(process.execPath, [path.join(FRONTEND, 'node_modules/vite/bin/vite.js'), '--port', '5391', '--strictPort'], { VITE_API_URL: API })
  await Promise.all([...LANES.map(url => backend(url)), backend(OLD_API, '--old'), up(`${WEB}/`, web)])
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  const wanted = process.argv.slice(2)
  const queue = Object.entries(journeys).filter(([name]) => !wanted.length || wanted.some(w => name.includes(w)))
  let failed = 0
  const lane = async (api) => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next
      let s
      try {
        await setMode(api, { reset: true })
        s = await open(browser, api)
        await run(s)
        assert.deepEqual(s.errors, [], 'no page errors')
        console.log(`ok    ${name}`)
      } catch (e) {
        failed++
        console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`)
      }
      await s?.context.close()
    }
  }
  await Promise.all(LANES.map(lane))
  await browser.close()
  console.log(failed ? `${failed} failed` : 'All journeys passed')
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e.message); process.exit(1) })
