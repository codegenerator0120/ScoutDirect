(() => {
  const el = (id) => document.getElementById(id);
  const states = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"];
  const statusChoices = ["none", "check", "send", "reject", "repeat"];
  const minColWidth = 48;
  let pageSize = 200;
  let debounceTimer = 0;
  let rows = [];
  let sortKey = "latest_published_at";
  let sortDir = "desc";
  let columnResizeArmed = false;
  let feedsOpen = false;

  const stateSelect = el("ss-state");
  if (stateSelect && stateSelect.options.length <= 1) {
    for (const code of states) stateSelect.append(new Option(code, code));
  }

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

  function usableWebsite(url) {
    const value = usableUrl(url);
    if (!value || /\/about\/?$/i.test(value)) return "";
    return value;
  }

  function usableUrl(url) {
    const value = String(url || "").trim();
    if (!value) return "";
    if (/substackcdn\.com|gstatic\.com|googleapis\.com|googletagmanager\.com|w3\.org|schema\.org|enable-javascript\.com/i.test(value)) return "";
    return value;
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
    const node = el("ss-status");
    node.hidden = !message;
    node.textContent = message || "";
    node.style.color = isError ? "#9b2c2c" : "";
  }

  function statusKey(status) {
    return statusChoices.includes(status) ? status : "none";
  }

  function locationText(row) {
    if (row.location) return row.location;
    const place = [row.city, row.state, row.country].filter(Boolean).join(", ");
    if (place) return place;
    if (row.location_status === "confirmed_us") return "United States";
    if (row.location_status === "outside_us") return "Outside US";
    return "";
  }

  function defaultLinks(row) {
    return [
      aboutUrl(row) && "About " + aboutUrl(row),
      (row.profile_url || row.publication_url) && "Substack " + (row.profile_url || row.publication_url),
      usableWebsite(row.portfolio_url) && "Website " + usableWebsite(row.portfolio_url),
      row.latest_article_url && "Article " + row.latest_article_url,
    ]
      .filter(Boolean)
      .join("\n");
  }

  function linksText(row) {
    const raw = row.links || defaultLinks(row);
    return String(raw || "")
      .split("\n")
      .filter((line) => {
        const url = (line.match(/https?:\/\/\S+/i) || [])[0];
        return !url || usableUrl(url);
      })
      .join("\n");
  }

  function plainText(node, multiline) {
    const value = node.innerText.replaceAll("\u00a0", " ");
    return multiline ? value.replace(/\n+$/, "") : value.replace(/\s+/g, " ").trim();
  }

  async function saveField(row, field, node, multiline) {
    const next = plainText(node, multiline);
    const previous = field === "location" ? locationText(row) : field === "links" ? linksText(row) : field === "latest_published_at" ? dateText(row) : row[field] || "";
    if (next === previous) return false;
    const res = await fetch("/api/substack/profiles/" + row.id, {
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
    node.textContent = field === "latest_published_at" ? dateText(row) || row[field] : row[field];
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

  function aboutUrl(row) {
    return row.about_url || (row.publication_url ? String(row.publication_url).replace(/\/?$/, "/") + "about" : "");
  }

  function dateText(row) {
    return row.latest_published_at ? String(row.latest_published_at).slice(0, 10) : "";
  }

  function params() {
    const q = new URLSearchParams();
    const map = {
      q: "ss-q",
      location: "ss-location",
      state: "ss-state",
      role: "ss-role",
      activity: "ss-activity",
      verification: "ss-verification",
      tech: "ss-tech",
      duplicate: "ss-duplicate",
    };
    for (const [key, id] of Object.entries(map)) {
      const value = el(id).value.trim();
      if (value) q.set(key, value);
    }
    if (el("ss-availability").checked) q.set("availability", "1");
    if (el("ss-linkedin").checked) q.set("linkedin", "1");
    if (el("ss-github").checked) q.set("github", "1");
    if (el("ss-website").checked) q.set("website", "1");
    q.set("page", "1");
    q.set("pageSize", String(pageSize));
    q.set("sort", "activity");
    return q;
  }

  function profileClipboardText(row) {
    return [
      ["Name", row.full_name || row.username],
      ["Status", statusKey(row.review_status)],
      ["Location", locationText(row)],
      ["Date", dateText(row)],
      ["Email", row.email],
      ["GitHub", row.github_url],
      ["LinkedIn", row.linkedin_url],
      ["About", aboutUrl(row)],
      ["Substack", row.profile_url || row.publication_url],
      ["Website", usableWebsite(row.portfolio_url)],
      ["Job title", row.job_title],
      ["Company", row.company],
      ["Skills", row.skills],
      ["Verification", row.identity_status],
      ["Latest article", row.latest_article_title],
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
    const root = el("ss-status-counts");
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
      const res = await fetch("/api/substack/profiles/" + row.id, {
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

  function profileCell(url) {
    const td = text("td");
    const stack = document.createElement("div");
    stack.className = "stack";
    if (url) stack.append(anchor(url, linkLabel(url)));
    else stack.append(text("span", "—"));
    td.append(stack);
    return td;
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
      const left = sortKey === "location" ? locationText(a) : sortKey === "full_name" ? a.full_name || a.username || "" : a[sortKey] || "";
      const right = sortKey === "location" ? locationText(b) : sortKey === "full_name" ? b.full_name || b.username || "" : b[sortKey] || "";
      return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" }) * dir;
    });
  }

  function render() {
    const visible = sorted(rows);
    renderStatusCounts(rows);
    document.querySelectorAll("#panel-substack thead th[data-key]").forEach((header) => {
      const active = header.dataset.key === sortKey;
      const label = header.querySelector(".th-label") || header;
      label.textContent = header.dataset.label + (active ? (sortDir === "asc" ? " ↑" : " ↓") : "");
      header.setAttribute("aria-sort", active ? (sortDir === "asc" ? "ascending" : "descending") : "none");
    });
    el("ss-export-csv").disabled = !visible.length;
    el("ss-table-wrap").hidden = !visible.length;
    el("ss-empty").hidden = visible.length > 0;
    el("ss-stamp").textContent = visible.length ? visible.length + " Substack profiles" : "";
    const rowsEl = el("ss-rows");
    rowsEl.replaceChildren();
    for (const [index, row] of visible.entries()) {
      const tr = document.createElement("tr");
      const no = text("td", String(index + 1), "no");
      const status = text("td");
      const statusStack = document.createElement("div");
      statusStack.className = "stack";
      statusStack.append(statusEditor(row));
      if (row.identity_status && row.identity_status !== "unverified") statusStack.append(text("small", row.identity_status === "confirmed" ? "Confirmed" : "Possible Match"));
      status.append(statusStack);
      const candidate = text("td");
      const who = document.createElement("div");
      who.className = "stack";
      const author = editor(row, "full_name", false, row.full_name || row.username || "");
      author.classList.add("who");
      who.append(author);
      const source = aboutUrl(row) || row.publication_url;
      if (source) who.append(anchor(source, "Substack · " + (dateText(row) || "profile")));
      if (row.job_title || row.company) who.append(text("small", [row.job_title, row.company].filter(Boolean).join(" · ")));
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
      grid.append(detailBlock("About", aboutUrl(row)));
      const bio = document.createElement("div");
      bio.append(text("label", "Biography"));
      bio.append(editor(row, "bio", true));
      grid.append(bio);
      grid.append(detailBlock("Latest article", [row.latest_article_title, row.latest_article_url].filter(Boolean).join("\n")));
      grid.append(detailBlock("Verification", [row.identity_status, row.identity_evidence].filter(Boolean).join(" · ")));
      grid.append(detailBlock("Location evidence", row.location_evidence));
      const verify = document.createElement("button");
      verify.type = "button";
      verify.textContent = "Verify professional profiles";
      verify.onclick = async () => {
        setStatus("Verifying professional profiles…");
        const res = await fetch("/api/substack/profiles/" + row.id + "/verify", { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatus(data.error || "Verification failed", true);
          return;
        }
        setStatus("Verification complete.");
        loadSubstack();
      };
      grid.append(verify);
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
      tr.append(no, status, candidate, editorCell(row, "location", locationText(row)), editorCell(row, "latest_published_at", dateText(row)), email, github, linkedin, linksCell(row), action);
      rowsEl.append(tr, extra);
    }
  }

  async function loadFeeds() {
    const res = await fetch("/api/substack/feeds");
    const data = res.ok ? await res.json() : { feeds: [] };
    const root = el("ss-feeds");
    root.replaceChildren();
    if (!data.feeds.length) {
      const empty = document.createElement("p");
      empty.textContent = "No RSS feeds configured yet.";
      root.append(empty);
      return;
    }
    for (const feed of data.feeds) {
      const row = document.createElement("div");
      row.textContent = (feed.label || feed.publication_url || feed.feed_url) + " · " + feed.feed_url + (feed.last_error ? " · " + feed.last_error : "");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ghost";
      remove.textContent = "Remove";
      remove.onclick = async () => {
        await fetch("/api/substack/feeds/" + feed.id, { method: "DELETE" });
        loadSubstack();
      };
      row.append(" ", remove);
      root.append(row);
    }
  }

  async function loadSubstack() {
    setStatus("Loading Substack profiles…");
    try {
      await loadFeeds();
      el("ss-feeds").hidden = !feedsOpen;
      const res = await fetch("/api/substack/profiles?" + params().toString());
      if (!res.ok) throw Error("Could not load Substack profiles");
      const data = await res.json();
      rows = (data.rows || []).map((row) => ({
        ...row,
        location: row.location || locationText(row),
        links: row.links || defaultLinks(row),
        latest_published_at: row.latest_published_at || "",
      }));
      render();
      setStatus("");
    } catch (error) {
      setStatus(error.message || "Substack load failed", true);
    }
  }

  function schedule() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => loadSubstack(), 250);
  }

  function enableColumnResize() {
    const table = document.querySelector("#ss-table-wrap table");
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
      const saved = JSON.parse(localStorage.getItem("scout-ss-col-widths") || "null");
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
            localStorage.setItem("scout-ss-col-widths", JSON.stringify(readWidths()));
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

  for (const id of ["ss-q", "ss-tech"]) el(id).addEventListener("input", schedule);
  for (const id of ["ss-location", "ss-state", "ss-role", "ss-activity", "ss-verification", "ss-duplicate", "ss-availability", "ss-linkedin", "ss-github", "ss-website"]) {
    el(id).addEventListener("change", schedule);
  }
  document.querySelectorAll("#panel-substack thead th[data-key]").forEach((header) => {
    header.onclick = () => {
      if (columnResizeArmed) return;
      if (sortKey === header.dataset.key) sortDir = sortDir === "asc" ? "desc" : "asc";
      else {
        sortKey = header.dataset.key;
        sortDir = header.dataset.key === "latest_published_at" ? "desc" : "asc";
      }
      render();
    };
  });
  el("ss-feeds-toggle").onclick = () => {
    feedsOpen = !feedsOpen;
    el("ss-feeds").hidden = !feedsOpen;
  };
  el("ss-fetch").onclick = async () => {
    const query = el("ss-query").value.trim();
    if (!query) {
      setStatus("Enter a Substack search query", true);
      return;
    }
    el("ss-fetch").disabled = true;
    setStatus("Searching Substack for “" + query + "”…");
    try {
      const res = await fetch("/api/substack/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data.error || "Search fetch failed");
      const message = "Found " + (data.found || 0) + " profiles, added " + (data.imported || 0) + " new.";
      await loadSubstack();
      setStatus(message);
    } catch (error) {
      setStatus(error.message || "Search fetch failed", true);
    } finally {
      el("ss-fetch").disabled = false;
    }
  };
  el("ss-query").addEventListener("keydown", (event) => {
    if (event.key === "Enter") el("ss-fetch").click();
  });
  el("ss-add").onclick = async () => {
    const url = el("ss-url").value.trim();
    if (!url) {
      setStatus("Enter a Substack publication, profile, or RSS URL", true);
      return;
    }
    setStatus("Importing public RSS…");
    const res = await fetch("/api/substack/feeds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data.error || "Import failed", true);
      return;
    }
    el("ss-url").value = "";
    setStatus(data.imported?.skipped ? "Imported feed, but the publication did not look technical." : "Import complete.");
    loadSubstack();
  };
  el("ss-refresh").onclick = async () => {
    setStatus("Refreshing configured feeds…");
    const res = await fetch("/api/substack/import", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data.error || "Refresh failed", true);
      return;
    }
    setStatus("Refresh complete.");
    loadSubstack();
  };
  el("ss-export-csv").onclick = () => {
    window.location = "/api/substack/export/csv?" + params().toString();
  };
  el("ss-export-json").onclick = () => {
    window.location = "/api/substack/export/json?" + params().toString();
  };
  el("ss-export-xlsx").onclick = () => {
    window.location = "/api/substack/export/xlsx?" + params().toString();
  };

  enableColumnResize();
  window.loadSubstack = loadSubstack;
})();
