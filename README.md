# Scout Direct

Node.js 24 or newer. No dependency installation required.

Scout reviews Hacker News “Who wants to be hired?” months and also discovers software engineers across multiple platforms.

## Tabs

- **HN** — existing monthly HN review table (unchanged workflow)
- **Substack** — configured publications and RSS feeds, US location review, professional verification
- **Jobicy** — public software-engineering talent profiles in the same review table as HN
- **Formation** — a saved list of people from one Formation network page
- **Manual** — people you add yourself
- **Discovery** — multi-platform candidates, filters, detail panel, verification
- **Fetch** — per-platform sync controls and history
- **Stats** — dashboard counts

## Quick start

```bash
npm run migrate
npm run build-db          # optional: fill legacy monthly HN tables
npm start
```

Open http://127.0.0.1:3000 — it redirects to the latest HN month, such as http://127.0.0.1:3000/hn/2026/december/

Site pages:

- `/hn/2026/december/` — HN review for that month
- `/discovery/` — multi-platform discovery
- `/elixir/`, `/golang/`, `/bubble/`, `/remote/`, `/devto/`, `/github/`, `/gitlab/` — discovery filtered to that site
- `/substack/` — Substack profiles
- `/jobicy/` — Jobicy talent profiles
- `/formation/` — Formation mentors and alumni
- `/manual/` — people added by hand
- `/fetch/` and `/stats/`

The HN tab only reads `months` / `candidates`. Changing the month does not fetch again. Earlier posts from the same profile are marked `repeat`, beside `reject`.

Month APIs:

- `GET /api/hn/2026/december/` — saved HN candidates for that month
- `PATCH /api/hn/2026/december/candidate` — edit one candidate (`position` plus changed fields)
- `GET /api/2026/december/` — same month through the older path

Site APIs:

- `GET /api/sites` — every source and its API paths
- `GET /api/hn` — Hacker News discovery people plus saved review months
- `GET /api/elixir`, `/api/golang`, `/api/bubble`, `/api/remote`, `/api/devto`, `/api/github`, `/api/gitlab`
- `GET /api/substack` — Substack profiles and configured feeds
- `GET /api/jobicy` — Jobicy talent profiles
- `POST /api/{site}/fetch` — fetch or refresh that site only
- `GET /api/{site}/history` and `GET /api/{site}/status`
- `GET /api/{site}/export/csv` and `GET /api/{site}/export/json`

`hn` and `hackernews` are the same site. Existing shared routes such as `/api/candidates` and `/api/substack/profiles` still work.

```bash
npm run fetch             # refresh HN months into the legacy table
npm run fetch:all         # multi-platform discovery into people tables
npm run fetch:hn
npm run fetch:elixir
npm run fetch:golang
npm run fetch:bubble
npm run fetch:remote
npm run fetch:devto
npm run fetch:substack
npm run fetch:jobicy
npm run verify
npm run backup
npm test
```

## Database

- Legacy tables `months` and `candidates` stay intact.
- Migration adds `people`, `person_sources`, `person_contacts`, `person_skills`, `person_profiles`, `verification_results`, `fetch_history`, `fetch_errors`, `app_settings`, `person_notes`, plus Substack tables `substack_feeds`, `substack_publications`, `substack_articles`, `substack_profiles`, and `substack_evidence`, plus `jobicy_profiles`.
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

## Substack

Substack is an independent source. Scout does not crawl Substack globally. Add public publication URLs, author profile URLs, or official RSS feeds.

Examples:

- Profile: `https://substack.com/@luminousmen`
- Publication: `https://luminousmen.substack.com/`
- About: `https://luminousmen.substack.com/about`
- RSS: `https://luminousmen.substack.com/feed`

In the Substack tab, enter a profile search query such as `software engineer` and choose **Fetch**. Scout searches public Substack profile results, the same People search as `https://substack.com/search/software%20engineer?searching=profile`, and imports profiles that are not already in the table. You can also paste a URL into the source field and choose **Add source**. Use **Refresh** to re-import every configured feed. The same import is available from the command line:

```bash
npm run fetch:substack
npm run fetch:substack -- https://luminousmen.substack.com/feed
```

The Substack view uses the same review table as HN: status, candidate, location, date, email, GitHub, LinkedIn, and links. Each row includes the public About URL, such as `https://luminousmen.substack.com/about`. Scout reads that public About page for the author name, bio, and published links. Use the location filter to narrow it to **United States**, **Unknown location**, or **Outside US**. Scout still does not infer location from a name, photo, language, time zone, or employer headquarters.

Open **Post** on a row and choose **Verify professional profiles** to compare explicit website, LinkedIn, and GitHub links. A matching username alone stays **Unverified**. LinkedIn and GitHub URLs are stored only when they are published; Scout does not guess them. Status values are `none`, `check`, `send`, `reject`, and `repeat`.

Supported Substack work includes RSS import, keyword matching, incremental article updates, duplicate association with existing Scout people, CSV/JSON/Excel export, and filters for role, activity, verification, skills, availability, and public profile links.

Known Substack limits: RSS is publication-specific; paywalled posts are not collected; LinkedIn pages are not scraped; custom domains work when they publish a public `/feed`; nontechnical newsletters are skipped.

## Jobicy

Jobicy is an independent source. Scout reads public talent listing pages such as `https://jobicy.com/talent/software-engineering` and public profile pages such as `https://jobicy.com/u/id76953`. It does not use Jobicy search URLs.

In the Jobicy tab, choose **Fetch** to import software-engineering profiles that are not already in the table. You can also paste a public profile URL and choose **Fetch**. The Jobicy view uses the same review table as HN: status, candidate, location, date, email, GitHub, LinkedIn, and links. Location comes from the published Jobicy location field. GitHub and LinkedIn URLs are stored only when they appear on the public profile.

```bash
npm run fetch:jobicy
npm run fetch:jobicy -- https://jobicy.com/u/id76953
```

## Formation

The Formation tab is a saved list of the people shown on `https://formation.dev/network/tech-mentorship`, taken once on 23 December 2026. Scout has no Fetch for this site, because Formation's [terms](https://formation.dev/terms) (section 5.3) prohibit scraping. You can edit rows, set statuses and export the list. It is stored in your local `scout.db`.

## Notes


- RemoteDevelopers and DEV forhire listings may return empty datasets; empty HTTP 200 is treated as “no useful data,” not success for hiring inventory.
- Elixir Forum may be unreachable from some networks; the connector records the error and other platforms continue.
- LinkedIn is URL capture/normalization only — no authenticated scraping.
- Outreach is never sent automatically.
