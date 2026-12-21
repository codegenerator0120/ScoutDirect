# Scout Direct

Node.js 24 or newer. No dependency installation required.

Scout reviews Hacker News “Who wants to be hired?” months and also discovers software engineers across multiple platforms.

## Tabs

- **Review** — existing monthly HN review table (unchanged workflow)
- **Discovery** — multi-platform candidates, filters, detail panel, verification
- **Fetch** — per-platform sync controls and history
- **Stats** — dashboard counts

## Quick start

```bash
npm run migrate
npm run build-db          # optional: fill legacy monthly HN tables
npm start
```

Open http://127.0.0.1:3000 — it redirects to the latest fetched month, such as http://127.0.0.1:3000/2026/december/

The Review tab only reads `months` / `candidates`. Changing the month does not fetch again. Earlier posts from the same profile are marked `repeat`, beside `reject`.

Month APIs:

- `GET /api/2026/december/` — saved candidates for that month
- `PATCH /api/2026/december/candidate` — edit one candidate (`position` plus changed fields)

```bash
npm run fetch             # refresh HN months into the legacy table
npm run fetch:all         # multi-platform discovery into people tables
npm run fetch:hn
npm run fetch:elixir
npm run fetch:golang
npm run fetch:bubble
npm run fetch:remote
npm run fetch:devto
npm run verify
npm run backup
npm test
```

## Database

- Legacy tables `months` and `candidates` stay intact.
- Migration adds `people`, `person_sources`, `person_contacts`, `person_skills`, `person_profiles`, `verification_results`, `fetch_history`, `fetch_errors`, `app_settings`, `person_notes`.
- `npm run migrate` backs up `scout.db` into `backups/` first.
- Existing HN rows are backfilled into Discovery once.

## Environment

Copy `.env.example` to `.env`. Optional tokens (`GITHUB_TOKEN`, `GITLAB_TOKEN`) improve verification limits. Missing tokens do not block startup.

## Ubuntu VPS

```bash
sudo apt update
# install Node.js 24+, then:
cd /path/to/ScoutDirect
cp .env.example .env
npm run migrate
npm start
# or under systemd / pm2 on 127.0.0.1:3000 behind nginx
```

Keep `scout.db`, `.env`, and `backups/` private.

## Notes

- RemoteDevelopers and DEV forhire listings may return empty datasets; empty HTTP 200 is treated as “no useful data,” not success for hiring inventory.
- Elixir Forum may be unreachable from some networks; the connector records the error and other platforms continue.
- LinkedIn is URL capture/normalization only — no authenticated scraping.
- Outreach is never sent automatically.
