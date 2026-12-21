(() => {
  const el = (id) => document.getElementById(id);
  const states = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"];
  let page = 1;
  let pageSize = 50;
  let total = 0;
  let selectedId = null;
  let debounceTimer = 0;
  let current = null;

  const stateSelect = el("ss-state");
  if (stateSelect && stateSelect.options.length <= 1) {
    for (const code of states) stateSelect.append(new Option(code, code));
  }

  function setStatus(message, isError) {
    const node = el("ss-status");
    node.hidden = !message;
    node.textContent = message || "";
    node.style.color = isError ? "#9b2c2c" : "";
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
      sort: "ss-sort",
    };
    for (const [key, id] of Object.entries(map)) {
      const value = el(id).value.trim();
      if (value) q.set(key, value);
    }
    if (el("ss-availability").checked) q.set("availability", "1");
    if (el("ss-linkedin").checked) q.set("linkedin", "1");
    if (el("ss-github").checked) q.set("github", "1");
    if (el("ss-website").checked) q.set("website", "1");
    q.set("page", String(page));
    q.set("pageSize", String(pageSize));
    return q;
  }

  function locationText(row) {
    const status = row.location_status === "confirmed_us" ? "Confirmed US" : row.location_status === "outside_us" ? "Outside US" : "Unknown";
    return [row.city, row.state, status].filter(Boolean).join(", ");
  }

  function identityText(value) {
    if (value === "confirmed") return "Confirmed";
    if (value === "possible_match") return "Possible Match";
    return "Unverified";
  }

  function linkCell(td, url, label) {
    td.replaceChildren();
    if (!url) {
      td.textContent = "—";
      return;
    }
    const href = /^https?:/i.test(url) ? url : "https://" + url;
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = label || url.replace(/^https?:\/\//, "");
    a.onclick = (event) => event.stopPropagation();
    td.append(a);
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
      const res = await fetch("/api/substack/profiles?" + params().toString());
      if (!res.ok) throw Error("Could not load Substack profiles");
      const data = await res.json();
      total = data.total || 0;
      page = data.page || page;
      pageSize = data.pageSize || pageSize;
      const rowsEl = el("ss-rows");
      rowsEl.replaceChildren();
      el("ss-empty").hidden = data.rows.length > 0;
      const from = total ? (page - 1) * pageSize + 1 : 0;
      const to = Math.min(page * pageSize, total);
      el("ss-count").textContent = total ? from + "–" + to + " of " + total : "0 results";
      el("ss-prev").disabled = page <= 1;
      el("ss-next").disabled = page * pageSize >= total;
      for (const row of data.rows) {
        const tr = document.createElement("tr");
        tr.dataset.id = row.id;
        if (Number(row.id) === selectedId) tr.classList.add("selected");
        const values = [
          row.full_name || row.username || "—",
          row.job_title || "—",
          locationText(row),
          row.company || "—",
          row.skills || "—",
        ];
        for (const value of values) {
          const td = document.createElement("td");
          td.textContent = value;
          tr.append(td);
        }
        const substack = document.createElement("td");
        linkCell(substack, row.profile_url || row.publication_url, row.username || "Publication");
        tr.append(substack);
        const about = document.createElement("td");
        const aboutUrl = row.about_url || (row.publication_url ? String(row.publication_url).replace(/\/?$/, "/") + "about" : "");
        linkCell(about, aboutUrl, aboutUrl ? aboutUrl.replace(/^https?:\/\//, "") : "");
        tr.append(about);
        const linkedin = document.createElement("td");
        linkCell(linkedin, row.linkedin_url, "LinkedIn");
        tr.append(linkedin);
        const github = document.createElement("td");
        linkCell(github, row.github_url, "GitHub");
        tr.append(github);
        const website = document.createElement("td");
        linkCell(website, row.portfolio_url, "Website");
        tr.append(website);
        const active = document.createElement("td");
        active.textContent = row.latest_published_at ? String(row.latest_published_at).slice(0, 10) : "—";
        tr.append(active);
        const verification = document.createElement("td");
        verification.textContent = identityText(row.identity_status);
        tr.append(verification);
        tr.onclick = () => openDetail(row.id);
        rowsEl.append(tr);
      }
      setStatus("");
    } catch (error) {
      setStatus(error.message || "Substack load failed", true);
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function field(label, value) {
    return "<p><span class=\"detail-label\">" + escapeHtml(label) + "</span>" + escapeHtml(value || "—") + "</p>";
  }

  async function openDetail(id) {
    selectedId = Number(id);
    const res = await fetch("/api/substack/profiles/" + id);
    if (!res.ok) {
      setStatus("Profile not found", true);
      return;
    }
    current = await res.json();
    const profile = current.profile;
    el("ss-detail").hidden = false;
    const articles = (current.articles || [])
      .map((article) => "<li>" + escapeHtml(article.title || "Untitled") + (article.published_at ? " · " + escapeHtml(String(article.published_at).slice(0, 10)) : "") + "</li>")
      .join("");
    const evidence = (current.evidence || [])
      .map((item) => "<p><strong>" + escapeHtml(item.kind) + "</strong> · " + escapeHtml(item.excerpt) + "</p>")
      .join("");
    el("ss-detail-body").innerHTML =
      "<h2>" + escapeHtml(profile.full_name || profile.username || "Substack profile") + "</h2>" +
      field("Job title", profile.job_title) +
      field("Company", profile.company) +
      field("Location", locationText(profile)) +
      field("Location evidence", profile.location_evidence) +
      field("Biography", profile.bio) +
      field("Skills", profile.skills) +
      field("Availability", profile.availability) +
      field("Publication", profile.publication_name) +
      field("About", profile.about_url || (profile.publication_url ? String(profile.publication_url).replace(/\/?$/, "/") + "about" : "")) +
      field("RSS", profile.feed_url) +
      field("Latest article", profile.latest_article_title) +
      field("Verification", identityText(profile.identity_status) + " · " + (profile.identity_evidence || "")) +
      field("First discovered", profile.first_discovered_at) +
      field("Last checked", profile.last_checked_at) +
      "<h3>Articles</h3><ul>" + (articles || "<li>No public articles stored.</li>") + "</ul>" +
      "<h3>Evidence</h3>" + (evidence || "<p>No verification evidence yet.</p>");
    loadSubstack();
  }

  function schedule() {
    page = 1;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => loadSubstack(), 250);
  }

  for (const id of ["ss-q", "ss-tech"]) el(id).addEventListener("input", schedule);
  for (const id of ["ss-location", "ss-state", "ss-role", "ss-activity", "ss-verification", "ss-sort", "ss-duplicate", "ss-availability", "ss-linkedin", "ss-github", "ss-website"]) {
    el(id).addEventListener("change", schedule);
  }
  el("ss-prev").onclick = () => {
    page = Math.max(1, page - 1);
    loadSubstack();
  };
  el("ss-next").onclick = () => {
    page += 1;
    loadSubstack();
  };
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
  el("ss-verify").onclick = async () => {
    if (!selectedId) return;
    setStatus("Verifying professional profiles…");
    const res = await fetch("/api/substack/profiles/" + selectedId + "/verify", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus(data.error || "Verification failed", true);
      return;
    }
    setStatus("Verification complete.");
    openDetail(selectedId);
  };
  function openUrl(url) {
    if (!url) return;
    window.open(/^https?:/i.test(url) ? url : "https://" + url, "_blank", "noopener,noreferrer");
  }
  el("ss-open-substack").onclick = () => openUrl(current?.profile?.about_url || current?.profile?.profile_url || current?.profile?.publication_url);
  el("ss-open-linkedin").onclick = () => openUrl(current?.profile?.linkedin_url);
  el("ss-open-github").onclick = () => openUrl(current?.profile?.github_url);
  el("ss-open-website").onclick = () => openUrl(current?.profile?.portfolio_url);
  for (const [id, path] of [
    ["ss-export-csv", "/api/substack/export/csv"],
    ["ss-export-json", "/api/substack/export/json"],
    ["ss-export-xlsx", "/api/substack/export/xlsx"],
  ]) {
    el(id).onclick = () => {
      window.location = path + "?" + params().toString();
    };
  }

  window.loadSubstack = loadSubstack;
})();
