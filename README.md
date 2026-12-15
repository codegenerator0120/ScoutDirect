# Scout Direct

Node.js 24 or newer. No dependency installation or credentials required.

The backend in `backend/` runs the scan API. The frontend in `frontend/` is the review page. Run `npm start` to serve both, then open http://127.0.0.1:3000. Use Run scan to search Hacker News. The process stays up, so you can search again without starting it over. Each successful scan replaces report.json. A failed scan leaves the previous report untouched.

Run `npm run scan` for one search in the terminal. Use Run demo in the service for fictional examples. Run `npm test` for offline tests.

Search by skills, location or handle and export visible rows to CSV. Analyze links reads resume, portfolio, and personal site pages named in the posts. Hosted files and private addresses are left for you to open. Review means one apparent email in the post. Check contact means zero or multiple addresses. Repeated in run flags shared identifiers across posts in this search only. Review the source to confirm identity, location, availability and contact preferences. LinkedIn checks compare links on HN and GitHub. Public repository samples cannot establish reliability. No email is sent.

Optional settings in .env include PORT (default 3000), HOST (default 127.0.0.1), MONTHS (1 to 24, default 1), GITHUB_TOKEN for higher limits and MAX_GITHUB (default 18 anonymous or 200 with token). Keep tokens and reports private.
