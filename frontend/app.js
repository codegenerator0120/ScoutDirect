const el = (id) => document.getElementById(id);
const statusEl = el("status");
const stampEl = el("stamp");
const statusCountsEl = el("status-counts");
const filtersEl = el("filters");
const yearEl = el("year");
const monthEl = el("month");
const searchEl = el("search");
const gotoNoEl = el("goto-no");
const gotoEl = el("goto");
const saveEl = el("save");
const themeEl = el("theme");
const tableWrap = el("table-wrap");
const rowsEl = el("rows");
const emptyEl = el("empty");

const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthSlug(month) {
  return monthNames[Number(month) - 1]?.toLowerCase() || "";
}

function periodFromPath(pathname) {
  const match = String(pathname || "").match(/^\/(?:hn\/)?(\d{4})\/([A-Za-z]+|\d{1,2})\/?$/);
  if (!match) return "";
  const named = monthNames.findIndex((name) => name.toLowerCase() === match[2].toLowerCase());
  let month = named >= 0 ? named + 1 : Number(match[2]);
  if (!Number.isInteger(month) || month < 1 || month > 12) return "";
  return match[1] + "-" + String(month).padStart(2, "0");
}

function periodPagePath(period) {
  if (!/^\d{4}-\d{2}$/.test(period || "")) return "/hn/";
  return "/hn/" + period.slice(0, 4) + "/" + monthSlug(period.slice(5, 7)) + "/";
}

function periodApiPath(period) {
  if (!/^\d{4}-\d{2}$/.test(period || "")) return "";
  return "/api/hn/" + period.slice(0, 4) + "/" + monthSlug(period.slice(5, 7));
}

function isReviewPath(pathname) {
  return /^\/(?:hn\/)?\d{4}\/[A-Za-z0-9]+\/?$/.test(String(pathname || "")) || /^\/hn\/?$/.test(String(pathname || ""));
}

function syncPeriodUrl(period) {
  if (!isReviewPath(location.pathname) && location.pathname !== "/") return;
  const next = periodPagePath(period);
  if (location.pathname === next) return;
  history.pushState({ period }, "", next);
}
let report = null;
let sortKey = "date";
let sortDir = "desc";
let visible = [];
let quiet = false;
let columnResizeArmed = false;
let loadPeriodSeq = 0;
const minColWidth = 48;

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

function sorted(rows) {
  const dir = sortDir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => String(a[sortKey] || "").localeCompare(String(b[sortKey] || ""), undefined, { numeric: true, sensitivity: "base" }) * dir);
}

function profileClipboardText(row) {
  const lines = [
    ["Author", row.author],
    ["Status", row.status],
    ["Location", row.location],
    ["Date", row.date],
    ["Email", row.email],
    ["Public GitHub email", row.profileEmail],
    ["GitHub", row.github],
    ["GitHub note", row.gh],
    ["Repos", row.repos],
    ["LinkedIn", row.linkedin],
    ["LinkedIn note", row.li],
    ["Links", row.links],
    ["Link check", [row.linkNote, row.pageEmail ? "On page: " + row.pageEmail : ""].filter(Boolean).join("\n")],
    ["Repeated identifiers", row.match],
    ["Repeat post", row.repeatPost ? "Yes" + (row.later ? " · later in " + row.later : "") : ""],
    ["Source", row.source],
  ]
    .filter(([, value]) => String(value || "").trim())
    .map(([label, value]) => label + ": " + String(value).trim());
  if (String(row.body || "").trim()) {
    lines.push("", "Post:", String(row.body).trim());
  }
  return lines.join("\n");
}

async function copyProfile(row, button) {
  const text = profileClipboardText(row);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  const previous = button.textContent;
  button.textContent = "Copied";
  clearTimeout(button._copyTimer);
  button._copyTimer = setTimeout(() => {
    button.textContent = previous;
  }, 1200);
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
    if (space < 1) item.append(anchor(line, linkLabel(line)));
    else item.append(text("small", line.slice(0, space)), document.createTextNode(" "), anchor(line.slice(space + 1), linkLabel(line.slice(space + 1))));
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

function plainText(node, multiline) {
  const value = node.innerText.replaceAll("\u00a0", " ");
  return multiline ? value.replace(/\n+$/, "") : value.replace(/\s+/g, " ").trim();
}

function note(message) {
  statusEl.hidden = !message;
  statusEl.textContent = message;
}

async function saveField(row, field, node, multiline) {
  const next = plainText(node, multiline);
  if (next === (row[field] || "")) return false;
  const previous = row[field] || "";
  const res = await fetch(periodApiPath(report.period) + "/candidate", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ period: report.period, position: row.position, [field]: next }),
  });
  if (!res.ok) {
    node.textContent = previous;
    const body = await res.json().catch(() => ({}));
    note(body.error || "Could not save.");
    return false;
  }
  const saved = await res.json();
  row[field] = typeof saved[field] === "string" ? saved[field] : next;
  node.textContent = row[field];
  note("Saved.");
  return true;
}

function fillProfile(node, value) {
  node.replaceChildren();
  const parts = String(value || "").split(", ").map((part) => part.trim()).filter(Boolean);
  parts.forEach((part, index) => {
    if (index) node.append(document.createTextNode(", "));
    const href = /^https?:\/\//i.test(part) ? part : "https://" + part;
    node.append(anchor(href, part));
  });
}

function profileEditor(row, field) {
  const node = editor(row, field, false);
  node.classList.add("profile");
  node.onblur = async () => {
    await saveField(row, field, node, false);
    fillProfile(node, row[field] || "");
  };
  fillProfile(node, row[field] || "");
  return node;
}

function editorCell(row, field) {
  const td = text("td");
  td.append(editor(row, field, false));
  return td;
}

function editor(row, field, multiline) {
  const node = document.createElement("div");
  node.className = "edit" + (multiline ? " multiline" : "");
  node.contentEditable = "true";
  node.spellcheck = false;
  node.setAttribute("role", "textbox");
  node.setAttribute("aria-label", field);
  node.textContent = row[field] || "";
  node.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    if (multiline && !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    node.blur();
  };
  node.onblur = () => saveField(row, field, node, multiline);
  return node;
}

const statusChoices = ["none", "check", "send", "reject", "repeat"];

function statusKey(status) {
  return statusChoices.includes(status) ? status : "none";
}

function renderStatusCounts() {
  if (!report) {
    statusCountsEl.hidden = true;
    statusCountsEl.replaceChildren();
    return;
  }
  const counts = { none: 0, check: 0, send: 0, reject: 0, repeat: 0 };
  for (const row of report.rows) counts[statusKey(row.status)] += 1;
  statusCountsEl.replaceChildren(
    ...statusChoices.map((key) => {
      const pill = document.createElement("span");
      pill.className = "pill status-count " + key;
      pill.textContent = key + " " + counts[key];
      return pill;
    }),
  );
  statusCountsEl.hidden = false;
}

function statusEditor(row) {
  const select = document.createElement("select");
  const choices = statusChoices;
  const current = statusKey(row.status);
  select.className = "edit-select " + current;
  select.setAttribute("aria-label", "Status");
  for (const choice of choices) {
    const option = document.createElement("option");
    option.value = choice;
    option.textContent = choice;
    select.append(option);
  }
  select.value = current;
  select.onchange = async () => {
    const next = select.value;
    if (next === row.status) return;
    const previous = row.status;
    const res = await fetch(periodApiPath(report.period) + "/candidate", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period: report.period, position: row.position, status: next }),
    });
    if (!res.ok) {
      select.value = previous;
      const body = await res.json().catch(() => ({}));
      note(body.error || "Could not save.");
      return;
    }
    row.status = next;
    select.className = "edit-select " + next;
    renderStatusCounts();
    note(row.repeatPost && next !== "repeat" ? "Saved. This is a repeat post." : "Saved.");
  };
  return select;
}

function render() {
  const query = searchEl.value.toLowerCase();
  visible = sorted(report.rows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(query)));
  renderStatusCounts();
  document.querySelectorAll("thead th[data-key]").forEach((header) => {
    const active = header.dataset.key === sortKey;
    const label = header.querySelector(".th-label") || header;
    label.textContent = header.dataset.label + (active ? (sortDir === "asc" ? " ↑" : " ↓") : "");
    header.setAttribute("aria-sort", active ? (sortDir === "asc" ? "ascending" : "descending") : "none");
  });
  saveEl.disabled = !visible.length;
  tableWrap.hidden = !visible.length;
  emptyEl.hidden = visible.length > 0;
  const label = monthNames[Number(monthEl.value) - 1] + " " + yearEl.value;
  emptyEl.textContent = query && report.rows.length ? "No candidates match this search." : "No saved candidates for " + label + ".";
  rowsEl.replaceChildren();
  for (const [index, row] of visible.entries()) {
    const tr = document.createElement("tr");
    tr.dataset.no = String(index + 1);
    const no = text("td", String(index + 1), "no");
    const status = text("td");
    const statusStack = document.createElement("div");
    statusStack.className = "stack";
    statusStack.append(statusEditor(row));
    if (row.repeatPost) statusStack.append(text("small", row.later ? "Repeat post · later in " + row.later : "Repeat post"));
    status.append(statusStack);
    const candidate = text("td");
    const who = document.createElement("div");
    who.className = "stack";
    const author = editor(row, "author", false);
    author.classList.add("who");
    who.append(author);
    who.append(anchor(row.source, "HN · " + row.date));
    if (row.prior) who.append(text("small", "Also posted: " + row.prior));
    candidate.append(who);
    const email = text("td");
    const emailStack = document.createElement("div");
    emailStack.className = "stack";
    emailStack.append(editor(row, "email", false));
    emailStack.append(text("small", row.profileEmail ? "Public GitHub email: " + row.profileEmail : "Check attribution before use"));
    email.append(emailStack);
    const github = text("td");
    const githubStack = document.createElement("div");
    githubStack.className = "stack";
    githubStack.append(profileEditor(row, "github"));
    githubStack.append(text("small", row.gh));
    if (row.repos) githubStack.append(text("small", row.repos));
    github.append(githubStack);
    const linkedin = text("td");
    const linkedinStack = document.createElement("div");
    linkedinStack.className = "stack";
    linkedinStack.append(profileEditor(row, "linkedin"));
    linkedinStack.append(text("small", row.li));
    linkedin.append(linkedinStack);
    const action = text("td");
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost";
    open.textContent = "Post";
    open.setAttribute("aria-expanded", "false");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "ghost";
    copy.textContent = "Copy";
    copy.title = "Copy all profile info";
    const extra = document.createElement("tr");
    extra.className = "detail";
    extra.hidden = true;
    const extraCell = document.createElement("td");
    extraCell.colSpan = 10;
    const grid = document.createElement("div");
    grid.className = "detail-grid";
    if (row.linkNote) grid.append(detailBlock("Link check", [row.linkNote, row.pageEmail ? "On page: " + row.pageEmail : ""].filter(Boolean).join("\n")));
    if (row.match) grid.append(detailBlock("Repeated identifiers", row.match));
    const post = document.createElement("div");
    post.append(text("label", "Candidate post"));
    post.append(editor(row, "body", true));
    grid.append(post);
    extraCell.append(grid);
    extra.append(extraCell);
    open.onclick = () => {
      extra.hidden = !extra.hidden;
      open.setAttribute("aria-expanded", String(!extra.hidden));
      open.textContent = extra.hidden ? "Post" : "Hide";
    };
    copy.onclick = () => copyProfile(row, copy);
    actions.append(open, copy);
    action.append(actions);
    const links = text("td");
    const linkStack = document.createElement("div");
    linkStack.className = "stack";
    const linkEdit = editor(row, "links", true);
    const linkView = document.createElement("div");
    const paintLinks = () => {
      linkView.replaceChildren(linkCell({ ...row }).firstChild);
    };
    linkEdit.onblur = async () => {
      if (await saveField(row, "links", linkEdit, true)) paintLinks();
    };
    paintLinks();
    linkStack.append(linkEdit, linkView);
    links.append(linkStack);
    tr.append(no, status, candidate, editorCell(row, "location"), editorCell(row, "date"), email, github, linkedin, links, action);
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
  sortKey = "date";
  sortDir = "desc";
  const label = data.period ? monthNames[Number(data.period.slice(5, 7)) - 1] + " " + data.period.slice(0, 4) + " · " : "";
  stampEl.textContent = label + data.rows.length + " from " + data.total + (data.demo ? " · demo" : "") + " · " + new Date(data.at).toLocaleString();
  if (data.period) {
    selectPeriod(data.period);
    syncPeriodUrl(data.period);
  }
  filtersEl.hidden = false;
  render();
}

document.querySelectorAll("thead th[data-key]").forEach((header) => {
  header.onclick = () => {
    if (!report || columnResizeArmed) return;
    if (sortKey === header.dataset.key) sortDir = sortDir === "asc" ? "desc" : "asc";
    else {
      sortKey = header.dataset.key;
      sortDir = header.dataset.key === "date" ? "desc" : "asc";
    }
    render();
  };
});

function enableColumnResize() {
  const table = document.querySelector("#table-wrap table");
  if (!table) return;
  const cols = [...table.querySelectorAll("colgroup col")];
  const headers = [...table.querySelectorAll("thead th")];
  if (!cols.length || cols.length !== headers.length) return;

  const readWidths = () => headers.map((header) => Math.max(minColWidth, Math.round(header.getBoundingClientRect().width)));
  const applyWidths = (widths) => {
    let total = 0;
    widths.forEach((width, index) => {
      const next = Math.max(minColWidth, Math.round(width));
      cols[index].style.width = next + "px";
      total += next;
    });
    table.style.width = total + "px";
  };
  const saveWidths = (widths) => {
    try {
      localStorage.setItem("scout-col-widths", JSON.stringify(widths));
    } catch {
      /* ignore quota / private mode */
    }
  };

  try {
    const saved = JSON.parse(localStorage.getItem("scout-col-widths") || "null");
    if (Array.isArray(saved) && saved.length === cols.length && saved.every((width) => Number.isFinite(Number(width)))) {
      applyWidths(saved.map((width) => Number(width)));
    }
  } catch {
    /* keep CSS defaults */
  }

  headers.forEach((header, index) => {
    if (header.querySelector(".col-resize-handle")) return;
    const handle = document.createElement("div");
    handle.className = "col-resize-handle";
    handle.title = "Drag to resize column";
    handle.setAttribute("aria-hidden", "true");
    header.append(handle);
    handle.onpointerdown = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      columnResizeArmed = true;
      const startX = event.clientX;
      const startWidths = readWidths();
      const pointerId = event.pointerId;
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        /* window listeners still drive the drag */
      }
      document.body.classList.add("col-resizing");
      const onMove = (moveEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const next = startWidths.slice();
        next[index] = Math.max(minColWidth, startWidths[index] + (moveEvent.clientX - startX));
        applyWidths(next);
      };
      const onUp = (upEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          /* already released */
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.classList.remove("col-resizing");
        saveWidths(readWidths());
        setTimeout(() => {
          columnResizeArmed = false;
        }, 0);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };
  });
}

enableColumnResize();

saveEl.onclick = () => {
  const cell = (value) => '"' + (/^\s*[=+@-]/.test(value) ? "'" : "") + String(value).replaceAll('"', '""') + '"';
  const csv = [Object.keys(visible[0]), ...visible.map((row) => Object.values(row))].map((row) => row.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv" }));
  a.download = "scout.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeEl.textContent = dark ? "Light" : "Dark";
  themeEl.setAttribute("aria-pressed", String(dark));
  themeEl.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  try {
    localStorage.setItem("scout-theme", dark ? "dark" : "light");
  } catch (e) {}
}
applyTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
themeEl.onclick = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

function gotoRow() {
  const number = Number(gotoNoEl.value);
  const rows = [...rowsEl.querySelectorAll("tr[data-no]")];
  for (const row of rows) row.classList.remove("goto-target");
  if (!Number.isInteger(number) || number < 1) {
    note("Enter a row number");
    return;
  }
  const target = rows.find((row) => Number(row.dataset.no) === number);
  if (!target) {
    note("No row " + number + " in this list");
    return;
  }
  note("");
  target.classList.add("goto-target");
  target.scrollIntoView({ block: "center", inline: "nearest" });
}

searchEl.oninput = () => report && render();
gotoEl.onclick = gotoRow;
gotoNoEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter") gotoRow();
});
async function loadPeriod() {
  const period = yearEl.value + "-" + monthEl.value;
  const seq = ++loadPeriodSeq;
  statusCountsEl.hidden = true;
  const res = await fetch(periodApiPath(period), { cache: "no-store" });
  if (seq !== loadPeriodSeq) return;
  if (!res.ok) {
    showReport({ rows: [], total: 0, period, at: new Date().toISOString(), demo: false });
    return;
  }
  showReport(await res.json());
}
function onPeriodChange() {
  if (!quiet) loadPeriod();
}
yearEl.onchange = onPeriodChange;
monthEl.onchange = onPeriodChange;
yearEl.oninput = onPeriodChange;
monthEl.oninput = onPeriodChange;
async function fillYears() {
  quiet = true;
  let periods = [];
  try {
    const status = await fetch("/api/status");
    if (status.ok) periods = (await status.json()).periods || [];
  } catch {
    periods = [];
  }
  const years = [...new Set(periods.map((period) => String(period).slice(0, 4)).filter((year) => /^\d{4}$/.test(year)))].sort();
  if (!years.length) years.push(String(new Date().getUTCFullYear()));
  const selected = yearEl.value;
  yearEl.replaceChildren();
  for (const year of years) {
    const option = document.createElement("option");
    option.value = year;
    option.textContent = year;
    yearEl.append(option);
  }
  yearEl.value = years.includes(selected) ? selected : years[years.length - 1];
  const fromUrl = periodFromPath(location.pathname);
  if (fromUrl) {
    const year = fromUrl.slice(0, 4);
    if (![...yearEl.options].some((option) => option.value === year)) {
      const option = document.createElement("option");
      option.value = year;
      option.textContent = year;
      yearEl.append(option);
    }
    yearEl.value = year;
    monthEl.value = fromUrl.slice(5, 7);
  } else {
    monthEl.value = "12";
  }
  quiet = false;
  filtersEl.hidden = false;
}
window.addEventListener("popstate", () => {
  const period = periodFromPath(location.pathname);
  if (!period || !report) return;
  selectPeriod(period);
  loadPeriod();
});
async function start() {
  await fillYears();
  loadPeriod();
}
start();
