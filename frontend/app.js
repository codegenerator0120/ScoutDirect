const el = (id) => document.getElementById(id);
const statusEl = el("status");
const introEl = el("intro");
const stampEl = el("stamp");
const listEl = el("list");
const filtersEl = el("filters");
const searchEl = el("search");
const saveEl = el("save");
const actionButtons = [el("scan"), el("demo")];

let report = null;
let filter = "All";
let visible = [];
let shown = "";

const esc = (x) => String(x).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function link(url, label) {
  return report.demo ? esc(label) : '<a target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + esc(label) + "</a>";
}

function profiles(names, prefix) {
  return names ? names.split(", ").map((n) => link(prefix + encodeURIComponent(n), n)).join(", ") : "No link";
}

function render() {
  const query = searchEl.value.toLowerCase();
  visible = report.rows.filter((row) => (filter === "All" || row.status === filter) && Object.values(row).join(" ").toLowerCase().includes(query));
  document.querySelectorAll("#filters button").forEach((button) => {
    button.className = button.dataset.key === filter ? "active" : "";
  });
  saveEl.disabled = !visible.length;
  listEl.innerHTML = visible.map((row) =>
    '<article><section><h2>' + esc(row.author) + '</h2><em class="' + (row.status === "Review" ? "" : "warn") + '">' + esc(row.status) + "</em>" + esc(row.location) + " " + link(row.source, "HN · " + row.date + " ↗") + '</section><aside><div><label>EMAIL IN POST</label>' + esc(row.email || "None detected") + "<small>" + esc(row.profileEmail ? "Public GitHub email: " + row.profileEmail : "Check attribution before use") + '</small></div><div><label>GITHUB</label>' + profiles(row.github, "https://github.com/") + "<small>" + esc(row.gh) + "</small><small>" + esc(row.repos) + '</small></div><div><label>LINKEDIN</label>' + profiles(row.linkedin, "https://www.linkedin.com/in/") + "<small>" + esc(row.li) + "</small></div></aside>" + (row.match ? "<pre>" + esc(row.match) + "</pre>" : "") + "<details><summary>Read candidate post</summary><pre>" + esc(row.body) + "</pre></details></article>"
  ).join("") || "<p>No candidates in this view.</p>";
}

function showReport(data) {
  report = data;
  filter = "All";
  stampEl.textContent = (data.demo ? "FICTIONAL DEMO   /   " : "") + new Date(data.at).toLocaleString();
  introEl.textContent = data.rows.length + " potential US engineers from " + data.total + " posts. Confirm location, identity and contact details in the original post.";
  filtersEl.hidden = false;
  filtersEl.querySelectorAll("button").forEach((button) => button.remove());
  for (const key of ["All", "Review", "Check contact", "Repeated in run"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.key = key;
    button.textContent = key + "  " + data.rows.filter((row) => key === "All" || row.status === key).length;
    button.onclick = () => {
      filter = key;
      render();
    };
    searchEl.before(button);
  }
  render();
}

function paint(state) {
  actionButtons.forEach((button) => {
    button.disabled = state.running;
  });
  if (state.running) statusEl.textContent = "Scanning Hacker News. This stays running until the search finishes.";
  else if (state.error) statusEl.textContent = "Scan stopped. No new report. " + state.error;
  else if (state.at) statusEl.textContent = state.candidates + " potential US engineers from " + state.total + " posts. Updated " + new Date(state.at).toLocaleString() + (state.demo ? ". Fictional demo." : ".");
  else statusEl.textContent = "No report yet. Run a scan to search Hacker News.";
  if (state.hasReport && !state.running && shown !== state.at) {
    shown = state.at;
    fetch("/api/report").then((res) => res.json()).then(showReport);
  }
}

async function refresh() {
  const state = await (await fetch("/api/status")).json();
  paint(state);
  if (state.running) setTimeout(refresh, 1000);
}

async function start(demo) {
  actionButtons.forEach((button) => {
    button.disabled = true;
  });
  statusEl.textContent = demo ? "Starting the fictional demo…" : "Starting a Hacker News scan…";
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ demo }),
  });
  const body = await res.json();
  if (!res.ok) {
    statusEl.textContent = body.error || "Scan did not start.";
    actionButtons.forEach((button) => {
      button.disabled = false;
    });
    return;
  }
  refresh();
}

saveEl.onclick = () => {
  const cell = (value) => '"' + (/^\s*[=+@-]/.test(value) ? "'" : "") + String(value).replaceAll('"', '""') + '"';
  const csv = [Object.keys(visible[0]), ...visible.map((row) => Object.values(row))].map((row) => row.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv" }));
  a.download = "scout.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

el("scan").onclick = () => start(false);
el("demo").onclick = () => start(true);
searchEl.oninput = () => report && render();
refresh();
