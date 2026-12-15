# Scout Direct

Node.js 24 or newer. No dependency installation or credentials required.

The backend in `backend/` serves the saved 2026 candidates. The frontend in `frontend/` is the review table. Run `npm run build-db` once to fill `scout.db` from Hacker News, then `npm start` and open http://127.0.0.1:3000. The page only reads that database. Changing the month does not fetch again. Run `npm run fetch` to check Hacker News again: edited cells stay as you left them, stored candidates stay, and only new posts are added. Run `npm run reset` to clear those edit locks, set every status back to none, and refetch.

Run `npm run scan` for one search in the terminal. Run `npm test` for offline tests.

Search by skills, location or handle and export visible rows to CSV. Resume, portfolio, and site notes are already stored with each candidate. Hosted files and private addresses are left for you to open. Status starts as none, and you can set it to check, send, or reject. Review the source to confirm identity, location, availability and contact preferences. LinkedIn checks compare links on HN and GitHub. Public repository samples cannot establish reliability. No email is sent.

Optional settings in .env include PORT (default 3000), HOST (default 127.0.0.1), MONTHS (1 to 24, default 1), GITHUB_TOKEN for higher limits and MAX_GITHUB (default 18 anonymous or 200 with token). Keep tokens and reports private.
