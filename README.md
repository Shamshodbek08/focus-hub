# Focus Hub

**A study timer that keeps an honest record.** You work in timed focus blocks with planned breaks, time individual practice questions, and log how each day went. The Review page then shows where your hours actually went: focus against breaks, which topics and difficulty levels cost the most time, and which kinds of mistakes keep coming back.

It is a plain-JavaScript web app with no build step. It works offline, installs to the home screen, and syncs between devices through Supabase when you sign in.

**Live:** https://focus-hub-tawny.vercel.app (single user, sign-ups closed). You can still use it without an account; your data then stays in that browser.

![Focus page](docs/screenshots/focus.png)

## Features

**Focus blocks and breaks**
- Pomodoro-style cycle with your own lengths: 50 min focus, 8 min short break, and a 16 min long break after every 4 blocks by default. There is a daily block limit (6 by default).
- Write a goal for each block, and tap **I drifted** whenever your attention wanders, so drift is counted rather than ignored.
- Nudges at the halfway point, when little time is left, and at optional check-ins ("are you still on …?"), as sound and system notifications.
- Minutes added to a running block stay on the clock but are never credited as focus, so the totals can't be padded.
- The timer runs on real timestamps: a sleeping laptop or a closed tab doesn't lose or invent time. If a block ends while you're away, the app asks what that time was.

**Before you start**
- A short checklist (phone away, sleep, water, movement), with the advice you wrote to yourself at the end of the previous day shown underneath.
- A plan list for today and tomorrow.

**Question timer**
- Time a single problem with subject, topic and difficulty (1 plug-in to 5 hardest), each level with its own target time.
- Log the result (clean solve, hint, saw the solution, failed) and the main error: concept gap, setup, algebra, units, misread, formula recall, or time.
- Anything not solved cleanly goes on a **redo list**.

**Daily check-in**
- Mood, energy, focus quality, biggest blocker, how the day compared to the plan, and three free-text prompts: how the day felt, what worked, and a suggestion for tomorrow.

**Review**
- Last 7 or 30 days: total focus, blocks finished, breaks taken, and your best day.
- Focus and breaks per day against a daily target line, with a table view.
- Breaks taken, cut short or skipped; how your days felt; patterns; questions by difficulty and by topic; mistakes by type.
- Every past block and break can be corrected afterwards.

**Your data**
- Download a full JSON backup and import it again, or export blocks and questions as CSV for a spreadsheet.

<p>
  <img src="docs/screenshots/review.png" alt="Review page" width="68%">
  <img src="docs/screenshots/phone.png" alt="Focus page on a phone, dark mode" width="24%">
</p>

## How it works

```
 Browser ──────────────── localStorage (always the first copy)
   │  core.js: timer, records, stats      ▲
   │  sync.js ─── changes both ways ──────┘
   ▼
 Supabase: Auth (email + password) and one table, records, protected by row-level security
```

- **Local first.** Every change is written to the browser immediately, so the app is instant and works offline. Signing in later merges what was done while signed out.
- **One table, newest edit wins.** Blocks, breaks, questions, days, settings and even the running timer are records of the form `(kind, id, data, updated_ms)`. A database trigger ignores an older edit that arrives after a newer one, and stamps each write with a sequence number. Devices fetch only "everything after the last number I saw".
- **Deletions sync too:** a deleted record is kept as a marker, so other devices learn about it.
- **Private by design.** Row-level security limits every user to their own rows; anonymous visitors get nothing. The Supabase URL and publishable key in `app/config.js` are meant to be public.
- **Offline and installable** through a service worker (network first, cached copy when offline) and a web app manifest.

The full database setup is in [`supabase/schema.sql`](supabase/schema.sql).

## Project structure

```
app/
  index.html, style.css     the page (light and dark themes)
  app.js                    UI: focus page, question timer, review, settings, account
  core.js                   all logic with no page or network code: timer states, storage, backups, stats
  sync.js                   Supabase Auth and record sync
  charts.js                 SVG charts
  sw.js, manifest.webmanifest   offline support and install
tests/                      core.test.mjs (timer, storage, stats), sync.test.mjs (sync against a fake server)
supabase/schema.sql         table, trigger and row-level security
```

## Run it

```bash
node --test tests/*.test.mjs   # 25 tests, no install needed
npx serve app                  # then open the address it prints
```

The app works without an account. To sync between devices with your own backend:

1. Create a free [Supabase](https://supabase.com) project and run `supabase/schema.sql` in its SQL Editor.
2. Put your project URL and publishable key in `app/config.js`.
3. Deploy the `app` folder to any static host. With Vercel: `npx vercel deploy --prod` from `app/`.
4. Create your account in the app, then turn off **Allow new users to sign up** in Supabase if it's just for you.
