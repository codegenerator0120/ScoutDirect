const el = (id) => document.getElementById(id);
const statusEl = el("status");
const stampEl = el("stamp");
const filtersEl = el("filters");
const yearEl = el("year");
const monthEl = el("month");
const searchEl = el("search");
const saveEl = el("save");
const tableWrap = el("table-wrap");
const rowsEl = el("rows");
const emptyEl = el("empty");
const actionButtons = [el("scan"), el("demo"), el("analyze")];

const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
let report = null;
let sortKey = "date";
let sortDir = "desc";
let visible = [];
let shown = "";
let requested = "";
let quiet = false;

function text(tag, value, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function anchor(url, label) {
  if (report.demo) return text("span", label);
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  return link;
}

function names(value, prefix) {
  const cell = document.createElement("div");
  cell.className = "stack";
  if (!value) cell.append(text("span", "—"));
  else {
    const line = document.createElement("div");
    value.split(", ").forEach((name, index) => {
      if (index) line.append(document.createTextNode(", "));
      line.append(anchor(prefix + encodeURIComponent(name), name));
    });
    cell.append(line);
  }
  return cell;
}

function sorted(rows) {
  const dir = sortDir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => String(a[sortKey] || "").localeCompare(String(b[sortKey] || ""), undefined, { numeric: true, sensitivity: "base" }) * dir);
}

function linkLabel(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, "");
    return parsed.hostname.replace(/^www\./, "") + path;
  } catch {
    return url;
  }
}
function linkCell(row) {
  const td = text("td");
  const stack = document.createElement("div");
  stack.className = "stack";
  const lines = (row.links || "").split("\n").filter(Boolean);
  if (!lines.length) stack.append(text("span", "—"));
  for (const line of lines) {
    const space = line.indexOf(" ");
    const item = document.createElement("div");
    item.append(text("small", line.slice(0, space)), document.createTextNode(" "), anchor(line.slice(space + 1), linkLabel(line.slice(space + 1))));
    stack.append(item);
  }
  if (row.linkNote) stack.append(text("small", row.linkNote));
  if (row.pageEmail) stack.append(text("small", "On page: " + row.pageEmail));
  td.append(stack);
  return td;
}
function detailBlock(label, value) {
  const block = document.createElement("div");
  block.append(text("label", label));
  block.append(text("pre", value || "None"));
  return block;
}

function render() {
  const query = searchEl.value.toLowerCase();
  visible = sorted(report.rows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(query)));
  document.querySelectorAll("thead th[data-key]").forEach((header) => {
    const active = header.dataset.key === sortKey;
    header.textContent = header.dataset.label + (active ? (sortDir === "asc" ? " ↑" : " ↓") : "");
    header.setAttribute("aria-sort", active ? (sortDir === "asc" ? "ascending" : "descending") : "none");
  });
  saveEl.disabled = !visible.length;
  tableWrap.hidden = !visible.length;
  emptyEl.hidden = visible.length > 0;
  const label = monthNames[Number(monthEl.value) - 1] + " " + yearEl.value;
  emptyEl.textContent = query ? "No candidates match this search." : report.total ? "No candidates in this view." : "No Who wants to be hired thread for " + label + ".";
  rowsEl.replaceChildren();
  for (const row of visible) {
    const tr = document.createElement("tr");
    const status = text("td");
    status.append(text("span", row.status, "pill" + (row.status === "Review" ? "" : " warn")));
    const candidate = text("td");
    const who = document.createElement("div");
    who.className = "stack";
    who.append(text("strong", row.author));
    who.append(anchor(row.source, "HN · " + row.date));
    candidate.append(who);
    const email = text("td");
    const emailStack = document.createElement("div");
    emailStack.className = "stack";
    emailStack.append(text("span", row.email || "None detected"));
    emailStack.append(text("small", row.profileEmail ? "Public GitHub email: " + row.profileEmail : "Check attribution before use"));
    email.append(emailStack);
    const github = text("td");
    const githubStack = names(row.github, "https://github.com/");
    githubStack.append(text("small", row.gh));
    if (row.repos) githubStack.append(text("small", row.repos));
    github.append(githubStack);
    const linkedin = text("td");
    const linkedinStack = names(row.linkedin, "https://www.linkedin.com/in/");
    linkedinStack.append(text("small", row.li));
    linkedin.append(linkedinStack);
    const action = text("td");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost";
    open.textContent = "Post";
    open.setAttribute("aria-expanded", "false");
    const extra = document.createElement("tr");
    extra.className = "detail";
    extra.hidden = true;
    const extraCell = document.createElement("td");
    extraCell.colSpan = 9;
    const grid = document.createElement("div");
    grid.className = "detail-grid";
    if (row.linkNote) grid.append(detailBlock("Link check", [row.linkNote, row.pageEmail ? "On page: " + row.pageEmail : ""].filter(Boolean).join("\n")));
    if (row.match) grid.append(detailBlock("Repeated identifiers", row.match));
    grid.append(detailBlock("Candidate post", row.body));
    extraCell.append(grid);
    extra.append(extraCell);
    open.onclick = () => {
      extra.hidden = !extra.hidden;
      open.setAttribute("aria-expanded", String(!extra.hidden));
      open.textContent = extra.hidden ? "Post" : "Hide";
    };
    action.append(open);
    tr.append(status, candidate, text("td", row.location), text("td", row.date), email, github, linkedin, linkCell(row), action);
    rowsEl.append(tr, extra);
  }
}

function selectPeriod(period) {
  if (!/^\d{4}-\d{2}$/.test(period || "")) return;
  quiet = true;
  yearEl.value = period.slice(0, 4);
  monthEl.value = period.slice(5, 7);
  quiet = false;
}
function showReport(data) {
  report = data;
  shown = data.at;
  sortKey = "date";
  sortDir = "desc";
  const label = data.period ? monthNames[Number(data.period.slice(5, 7)) - 1] + " " + data.period.slice(0, 4) + " · " : "";
  stampEl.textContent = label + data.rows.length + " from " + data.total + (data.demo ? " · demo" : "") + " · " + new Date(data.at).toLocaleString();
  if (data.period) selectPeriod(data.period);
  filtersEl.hidden = false;
  render();
}

function paint(state) {
  actionButtons.forEach((button) => {
    button.disabled = state.running || state.analyzing;
  });
  yearEl.disabled = state.running || state.analyzing;
  monthEl.disabled = state.running || state.analyzing;
  let message = "";
  if (state.running) message = "Scanning " + (requested ? monthNames[Number(requested.slice(5, 7)) - 1] + " " + requested.slice(0, 4) : "Hacker News") + ". This stays running until the search finishes.";
  else if (state.analyzing) message = "Reading resume, portfolio, and site pages linked in the posts.";
  else if (state.error) message = "Scan stopped. No new result. " + state.error;
  else if (!state.at) message = "No result yet. Run a scan to search Hacker News.";
  statusEl.hidden = !message;
  statusEl.textContent = message;
  if (state.hasReport && !state.running && !state.analyzing && shown !== state.at) {
    const period = requested || state.period || "";
    fetch(period ? "/api/report?period=" + period : "/api/report")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && showReport(data));
  }
}

async function refresh() {
  const state = await (await fetch("/api/status")).json();
  paint(state);
  if (state.running || state.analyzing) setTimeout(refresh, 1000);
}

async function start(extra = {}) {
  const demo = extra.demo === true;
  const period = yearEl.value + "-" + monthEl.value;
  requested = demo ? "" : period;
  actionButtons.forEach((button) => {
    button.disabled = true;
  });
  yearEl.disabled = true;
  monthEl.disabled = true;
  statusEl.hidden = false;
  statusEl.textContent = demo ? "Starting the fictional demo…" : "Loading " + monthNames[Number(monthEl.value) - 1] + " " + yearEl.value + "…";
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(demo ? { demo: true } : { year: Number(yearEl.value), month: Number(monthEl.value), refresh: extra.refresh === true }),
  });
  const body = await res.json();
  if (res.status === 200) {
    showReport(body);
    refresh();
    return;
  }
  if (!res.ok) {
    statusEl.textContent = body.error || "Scan did not start.";
    actionButtons.forEach((button) => {
      button.disabled = false;
    });
    yearEl.disabled = false;
    monthEl.disabled = false;
    return;
  }
  refresh();
}

document.querySelectorAll("thead th[data-key]").forEach((header) => {
  header.onclick = () => {
    if (!report) return;
    if (sortKey === header.dataset.key) sortDir = sortDir === "asc" ? "desc" : "asc";
    else {
      sortKey = header.dataset.key;
      sortDir = header.dataset.key === "date" ? "desc" : "asc";
    }
    render();
  };
});

saveEl.onclick = () => {
  const cell = (value) => '"' + (/^\s*[=+@-]/.test(value) ? "'" : "") + String(value).replaceAll('"', '""') + '"';
  const csv = [Object.keys(visible[0]), ...visible.map((row) => Object.values(row))].map((row) => row.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv" }));
  a.download = "scout.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

async function analyze() {
  actionButtons.forEach((button) => {
    button.disabled = true;
  });
  statusEl.textContent = "Reading resume, portfolio, and site pages linked in the posts.";
  const res = await fetch("/api/analyze", { method: "POST" });
  const body = await res.json();
  if (!res.ok) {
    statusEl.textContent = body.error || "Link analysis did not start.";
    actionButtons.forEach((button) => {
      button.disabled = false;
    });
    return;
  }
  refresh();
}
el("scan").onclick = () => start({ refresh: true });
el("demo").onclick = () => start({ demo: true });
el("analyze").onclick = () => analyze();
searchEl.oninput = () => report && render();
yearEl.onchange = () => {
  if (!quiet) start();
};
monthEl.onchange = () => {
  if (!quiet) start();
};
function fillYears() {
  const now = new Date();
  quiet = true;
  for (let year = now.getUTCFullYear(); year >= 2011; year--) {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = String(year);
    yearEl.append(option);
  }
  yearEl.value = String(now.getUTCFullYear());
  monthEl.value = String(now.getUTCMonth() + 1).padStart(2, "0");
  quiet = false;
  filtersEl.hidden = false;
}
fillYears();
refresh();
