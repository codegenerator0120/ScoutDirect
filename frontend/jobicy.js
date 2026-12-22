(() => {
  const el = (id) => document.getElementById(id);
  const statusChoices = ["none", "check", "send", "reject", "repeat"];
  const minColWidth = 48;
  let pageSize = 2000;
  let debounceTimer = 0;
  let rows = [];
  let sortKey = "member_since";
  let sortDir = "desc";
  let columnResizeArmed = false;

  function text(tag, value, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function hrefOf(url) {
    if (!url) return "";
    return /^https?:/i.test(url) ? url : "https://" + url;
  }

  function linkLabel(url) {
    try {
      const parsed = new URL(hrefOf(url));
      const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, "");
      return parsed.hostname.replace(/^www\./, "") + path;
    } catch {
      return url;
    }
  }

  function anchor(url, label) {
    const link = document.createElement("a");
    link.href = hrefOf(url);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label || linkLabel(url);
    return link;
  }

  function setStatus(message, isError) {
    const node = el("jb-status");
    node.hidden = !message;
    node.textContent = message || "";
    node.style.color = isError ? "#9b2c2c" : "";
  }

  function statusKey(status) {
    return statusChoices.includes(status) ? status : "none";
  }

  function locationText(row) {
    if (row.location) return row.location;
    return [row.city, row.state, row.country].filter(Boolean).join(", ");
  }

  function dateText(row) {
    return row.member_since ? String(row.member_since).slice(0, 10) : "";
  }

  function defaultLinks(row) {
    return [row.profile_url && "Jobicy " + row.profile_url, row.portfolio_url && "Website " + row.portfolio_url].filter(Boolean).join("\n");
  }

  function linksText(row) {
    return row.links || defaultLinks(row);
  }

  function plainText(node, multiline) {
    const value = node.innerText.replaceAll("\u00a0", " ");
    return multiline ? value.replace(/\n+$/, "") : value.replace(/\s+/g, " ").trim();
  }

  async function saveField(row, field, node, multiline) {
    const next = plainText(node, multiline);
    const previous = field === "location" ? locationText(row) : field === "links" ? linksText(row) : field === "member_since" ? dateText(row) : row[field] || "";
    if (next === previous) return false;
    const res = await fetch("/api/jobicy/profiles/" + row.id, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [field]: next }),
    });
    if (!res.ok) {
      node.textContent = previous;
      const body = await res.json().catch(() => ({}));
      setStatus(body.error || "Could not save.", true);
      return false;
    }
    const saved = await res.json();
    row[field] = typeof saved[field] === "string" ? saved[field] : next;
    if (field === "location") row.location = row[field];
    node.textContent = field === "member_since" ? dateText(row) || row[field] : row[field];
    setStatus("Saved.");
    return true;
  }

  function fillProfile(node, value) {
    node.replaceChildren();
    const parts = String(value || "").split(", ").map((part) => part.trim()).filter(Boolean);
    parts.forEach((part, index) => {
      if (index) node.append(document.createTextNode(", "));
      node.append(anchor(part, part));
    });
  }

  function editor(row, field, multiline, display) {
    const node = document.createElement("div");
    node.className = "edit" + (multiline ? " multiline" : "");
    node.contentEditable = "true";
    node.spellcheck = false;
    node.setAttribute("role", "textbox");
    node.setAttribute("aria-label", field);
    node.textContent = display !== undefined ? display : row[field] || "";
    node.onkeydown = (event) => {
      if (event.key !== "Enter") return;
      if (multiline && !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      node.blur();
    };
    node.onblur = () => saveField(row, field, node, multiline);
    return node;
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

  function editorCell(row, field, display) {
    const td = text("td");
    td.append(editor(row, field, false, display));
    return td;
  }

  function params() {
    const q = new URLSearchParams();
    const location = el("jb-location").value.trim();
    const search = el("jb-q").value.trim();
    if (location) q.set("location", location);
    if (search) q.set("q", search);
    q.set("page", "1");
    q.set("pageSize", String(pageSize));
    q.set("sort", "discovered");
    return q;
  }

  function profileClipboardText(row) {
    return [
      ["Name", row.full_name],
      ["Status", statusKey(row.review_status)],
      ["Location", locationText(row)],
      ["Date", dateText(row)],
      ["Email", row.email],
      ["GitHub", row.github_url],
      ["LinkedIn", row.linkedin_url],
      ["Jobicy", row.profile_url],
      ["Website", row.portfolio_url],
      ["Job title", row.job_title],
      ["Skills", row.skills],
    ]
      .filter(([, value]) => String(value || "").trim())
      .map(([label, value]) => label + ": " + String(value).trim())
      .concat(String(row.bio || "").trim() ? ["", "About:", String(row.bio).trim()] : [])
      .join("\n");
  }

  async function copyProfile(row, button) {
    const value = profileClipboardText(row);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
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

  function renderStatusCounts(list) {
    const root = el("jb-status-counts");
    const counts = { none: 0, check: 0, send: 0, reject: 0, repeat: 0 };
    for (const row of list) counts[statusKey(row.review_status)] += 1;
    root.replaceChildren(
      ...statusChoices.map((key) => {
        const pill = document.createElement("span");
        pill.className = "pill status-count " + key;
        pill.textContent = key + " " + counts[key];
        return pill;
      }),
    );
    root.hidden = !list.length;
  }

  function statusEditor(row) {
    const select = document.createElement("select");
    const current = statusKey(row.review_status);
    select.className = "edit-select " + current;
    select.setAttribute("aria-label", "Status");
    for (const choice of statusChoices) {
      const option = document.createElement("option");
      option.value = choice;
      option.textContent = choice;
      select.append(option);
    }
    select.value = current;
    select.onchange = async () => {
      const next = select.value;
      if (next === statusKey(row.review_status)) return;
      const previous = statusKey(row.review_status);
      const res = await fetch("/api/jobicy/profiles/" + row.id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ review_status: next }),
      });
      if (!res.ok) {
        select.value = previous;
        const body = await res.json().catch(() => ({}));
        setStatus(body.error || "Could not save.", true);
        return;
      }
      row.review_status = next;
      select.className = "edit-select " + next;
      renderStatusCounts(rows);
      setStatus("Saved.");
    };
    return select;
  }

  function paintLinks(view, row) {
    view.replaceChildren();
    const stack = document.createElement("div");
    stack.className = "stack";
    const lines = linksText(row).split("\n").filter(Boolean);
    if (!lines.length) stack.append(text("span", "—"));
    for (const line of lines) {
      const space = line.indexOf(" ");
      const item = document.createElement("div");
      if (space < 1) item.append(anchor(line, linkLabel(line)));
      else item.append(text("small", line.slice(0, space)), document.createTextNode(" "), anchor(line.slice(space + 1), linkLabel(line.slice(space + 1))));
      stack.append(item);
    }
    view.append(stack);
  }

  function linksCell(row) {
    const td = text("td");
    const stack = document.createElement("div");
    stack.className = "stack";
    const linkEdit = editor(row, "links", true, linksText(row));
    const linkView = document.createElement("div");
    linkEdit.onblur = async () => {
      if (await saveField(row, "links", linkEdit, true)) paintLinks(linkView, row);
    };
    paintLinks(linkView, row);
    stack.append(linkEdit, linkView);
    td.append(stack);
    return td;
  }

  function detailBlock(label, value) {
    const block = document.createElement("div");
    block.append(text("label", label));
    block.append(text("pre", value || "None"));
    return block;
  }

  function sorted(list) {
    const dir = sortDir === "asc" ? 1 : -1;
    return list.slice().sort((a, b) => {
      const left = sortKey === "location" ? locationText(a) : sortKey === "full_name" ? a.full_name || "" : a[sortKey] || "";
      const right = sortKey === "location" ? locationText(b) : sortKey === "full_name" ? b.full_name || "" : b[sortKey] || "";
      return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" }) * dir;
    });
  }

  function render() {
    const visible = sorted(rows);
    renderStatusCounts(rows);
    document.querySelectorAll("#panel-jobicy thead th[data-key]").forEach((header) => {
      const active = header.dataset.key === sortKey;
      const label = header.querySelector(".th-label") || header;
      label.textContent = header.dataset.label + (active ? (sortDir === "asc" ? " ↑" : " ↓") : "");
      header.setAttribute("aria-sort", active ? (sortDir === "asc" ? "ascending" : "descending") : "none");
    });
    el("jb-export-csv").disabled = !visible.length;
    el("jb-table-wrap").hidden = !visible.length;
    el("jb-empty").hidden = visible.length > 0;
    el("jb-stamp").textContent = visible.length ? visible.length + " Jobicy profiles" : "";
    const rowsEl = el("jb-rows");
    rowsEl.replaceChildren();
    for (const [index, row] of visible.entries()) {
      const tr = document.createElement("tr");
      tr.dataset.no = String(index + 1);
      const no = text("td", String(index + 1), "no");
      const status = text("td");
      const statusStack = document.createElement("div");
      statusStack.className = "stack";
      statusStack.append(statusEditor(row));
      status.append(statusStack);
      const candidate = text("td");
      const who = document.createElement("div");
      who.className = "stack";
      const author = editor(row, "full_name", false, row.full_name || "");
      author.classList.add("who");
      who.append(author);
      if (row.profile_url) who.append(anchor(row.profile_url, "Jobicy · " + (dateText(row) || "profile")));
      if (row.job_title) who.append(text("small", row.job_title));
      candidate.append(who);
      const email = text("td");
      const emailStack = document.createElement("div");
      emailStack.className = "stack";
      emailStack.append(editor(row, "email", false));
      emailStack.append(text("small", row.email ? "Public profile email" : "Check attribution before use"));
      email.append(emailStack);
      const github = text("td");
      const githubStack = document.createElement("div");
      githubStack.className = "stack";
      githubStack.append(profileEditor(row, "github_url"));
      if (row.skills) githubStack.append(text("small", row.skills));
      github.append(githubStack);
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
      grid.append(detailBlock("Jobicy", row.profile_url));
      const bio = document.createElement("div");
      bio.append(text("label", "Biography"));
      bio.append(editor(row, "bio", true));
      grid.append(bio);
      grid.append(detailBlock("Availability", [row.availability, row.experience_level, row.work_preference, row.salary].filter(Boolean).join(" · ")));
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
      const linkedin = text("td");
      const linkedinStack = document.createElement("div");
      linkedinStack.className = "stack";
      linkedinStack.append(profileEditor(row, "linkedin_url"));
      linkedin.append(linkedinStack);
      tr.append(no, status, candidate, editorCell(row, "location", locationText(row)), editorCell(row, "member_since", dateText(row)), email, github, linkedin, linksCell(row), action);
      rowsEl.append(tr, extra);
    }
  }

  async function loadJobicy() {
    setStatus("Loading Jobicy profiles…");
    try {
      const res = await fetch("/api/jobicy/profiles?" + params().toString());
      if (!res.ok) throw Error("Could not load Jobicy profiles");
      const data = await res.json();
      rows = (data.rows || []).map((row) => ({
        ...row,
        location: row.location || locationText(row),
        links: row.links || defaultLinks(row),
        member_since: row.member_since || "",
      }));
      render();
      setStatus("");
    } catch (error) {
      setStatus(error.message || "Jobicy load failed", true);
    }
  }

  function schedule() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => loadJobicy(), 250);
  }

  function gotoRow() {
    const raw = el("jb-goto-no").value.trim();
    const number = Number(raw);
    if (!Number.isInteger(number) || number < 1) {
      setStatus("Enter a row number", true);
      return;
    }
    const row = document.querySelector('#jb-rows tr[data-no="' + number + '"]');
    if (!row) {
      setStatus("No row " + number + " in this list", true);
      return;
    }
    document.querySelectorAll("#jb-rows tr.goto-target").forEach((item) => item.classList.remove("goto-target"));
    row.classList.add("goto-target");
    row.scrollIntoView({ block: "center" });
    setStatus("Row " + number);
  }

  function enableColumnResize() {
    const table = document.querySelector("#jb-table-wrap table");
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
    try {
      const saved = JSON.parse(localStorage.getItem("scout-jb-col-widths") || "null");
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
          try {
            localStorage.setItem("scout-jb-col-widths", JSON.stringify(readWidths()));
          } catch {
            /* ignore quota / private mode */
          }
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

  el("jb-q").addEventListener("input", schedule);
  el("jb-location").addEventListener("change", schedule);
  document.querySelectorAll("#panel-jobicy thead th[data-key]").forEach((header) => {
    header.onclick = () => {
      if (columnResizeArmed) return;
      if (sortKey === header.dataset.key) sortDir = sortDir === "asc" ? "desc" : "asc";
      else {
        sortKey = header.dataset.key;
        sortDir = header.dataset.key === "member_since" ? "desc" : "asc";
      }
      render();
    };
  });
  el("jb-goto").onclick = gotoRow;
  el("jb-goto-no").addEventListener("keydown", (event) => {
    if (event.key === "Enter") gotoRow();
  });
  el("jb-fetch").onclick = async () => {
    const url = el("jb-url").value.trim();
    el("jb-fetch").disabled = true;
    setStatus(url ? "Importing that Jobicy profile…" : "Fetching public Jobicy software-engineering profiles…");
    try {
      const res = await fetch("/api/jobicy/fetch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(url ? { url } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || "Jobicy fetch failed");
      const message = data.profile
        ? "Imported " + (data.profile.fullName || data.profile.jobicyId) + "."
        : "Found " + (data.found || 0) + " profiles, added " + (data.imported || 0) + " new, updated " + (data.enriched || 0) + " profile pages.";
      if (url) el("jb-url").value = "";
      await loadJobicy();
      setStatus(message);
    } catch (error) {
      setStatus(error.message || "Jobicy fetch failed", true);
    } finally {
      el("jb-fetch").disabled = false;
    }
  };
  el("jb-url").addEventListener("keydown", (event) => {
    if (event.key === "Enter") el("jb-fetch").click();
  });
  el("jb-export-csv").onclick = () => {
    window.location = "/api/jobicy/export/csv?" + params().toString();
  };
  el("jb-export-json").onclick = () => {
    window.location = "/api/jobicy/export/json?" + params().toString();
  };

  enableColumnResize();
  window.loadJobicy = loadJobicy;
})();
