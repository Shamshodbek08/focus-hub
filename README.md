# Focus Hub

A personal focus timer and study log: timed focus blocks and breaks, a question log (time, result, mistake type), a short daily check-in, and charts. It works offline as an installable web app and syncs across devices through Supabase.

Live: https://focus-hub-tawny.vercel.app (sign-ups are closed; it is a single-user app).

## How it is built
- Plain HTML, CSS and JavaScript modules in `app/`, with no build step.
- `core.js`: all logic (timer, storage, stats), with no page or network code.
- `sync.js`: syncs records with a Supabase table. Every record carries an edit time, and the newest edit wins.
- `sw.js` + `manifest.webmanifest`: offline support and "Add to Home Screen".
- `config.js` holds the Supabase URL and publishable key. Both are meant to be public; sign-in and database row-level security decide who can read what.

## Run the tests
```
node --test tests/*.test.mjs
```

## Run locally
Serve the `app` folder with any static server, e.g. `npx serve app`, and open the address it prints.

## Deploy
From `app/`: `npx vercel deploy --prod`.
