# Scout Direct
Extract the ZIP and open PowerShell in the folder with package.json. Use Node.js 24 or newer. No dependency installation or credentials required.

Run `npm start` to search Hacker News. When it finishes, run `Start-Process .\report.html` on Windows. Each successful scan replaces the report. A failed run leaves the previous report untouched.

Search by skills, location or handle and export visible rows to CSV. Review means one apparent email in the post. Check contact means zero or multiple addresses. Repeated in run flags shared identifiers across posts in this search only. Review the source to confirm identity, location, availability and contact preferences. LinkedIn checks compare links on HN and GitHub. Public repository samples cannot establish reliability. No email is sent.

Optional settings in .env include MONTHS (1 to 24, default 1), GITHUB_TOKEN for higher limits and MAX_GITHUB (default 18 anonymous or 200 with token). Keep tokens and reports private.
Open demo.html for fictional examples. Run npm test for offline tests.
# ScoutDirect
