(() => {
  const el = (id) => document.getElementById(id);
  const tabs = document.getElementById("tabs");
  const panels = [...document.querySelectorAll(".panel")];

  const siteTabs = {
    discovery: "discovery",
    substack: "substack",
    jobicy: "jobicy",
    formation: "formation",
    manual: "manual",
    elixir: "discovery",
    golang: "discovery",
    bubble: "discovery",
    remote: "discovery",
    devto: "discovery",
    github: "discovery",
    gitlab: "discovery",
    fetch: "fetch",
    stats: "stats",
  };

  function reviewPagePath() {
    const year = document.getElementById("year")?.value;
    const month = document.getElementById("month")?.value;
    const names = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const slug = names[Number(month) - 1];
    return year && slug ? "/hn/" + year + "/" + slug + "/" : "/hn/";
  }

  function pathForTab(name) {
    if (name === "review") return reviewPagePath();
    if (name === "discovery") {
      const platform = document.getElementById("d-platform")?.value;
      if (platform && platform !== "hackernews" && platform !== "substack" && platform !== "jobicy" && platform !== "formation" && platform !== "manual") return "/" + platform + "/";
      return "/discovery/";
    }
    return "/" + name + "/";
  }

  function routeFromPath(pathname) {
    const path = String(pathname || "");
    if (/^\/(?:hn\/)?\d{4}\/[A-Za-z0-9]+\/?$/.test(path) || /^\/hn\/?$/.test(path)) return { tab: "review" };
    const match = path.match(/^\/([A-Za-z]+)\/?$/);
    if (!match) return null;
    const slug = match[1].toLowerCase();
    if (slug === "hn" || slug === "hackernews") return { tab: "review" };
    if (!siteTabs[slug]) return null;
    return { tab: siteTabs[slug], platform: siteTabs[slug] === "discovery" && slug !== "discovery" ? slug : "" };
  }

  function syncTabUrl(name) {
    const next = pathForTab(name);
    if (!next || location.pathname === next) return;
    history.pushState({ tab: name }, "", next);
  }

  function showTab(name, options) {
    for (const button of tabs.querySelectorAll(".tab")) button.classList.toggle("active", button.dataset.tab === name);
    for (const panel of panels) {
      const active = panel.dataset.panel === name;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    }
    try {
      localStorage.setItem("scout-tab", name);
    } catch (e) {}
    if (!options || options.push !== false) syncTabUrl(name);
    if (name === "discovery") loadDiscovery();
    if (name === "substack" && window.loadSubstack) window.loadSubstack();
    if (name === "jobicy" && window.loadJobicy) window.loadJobicy();
    if (name === "formation" && window.loadFormation) window.loadFormation();
    if (name === "manual" && window.loadManual) window.loadManual();
    if (name === "fetch") loadFetch();
    if (name === "stats") loadStats();
  }

  tabs.addEventListener("click", (event) => {
    const button = event.target.closest(".tab");
    if (!button) return;
    if (button.dataset.tab === "discovery" && el("d-platform")) el("d-platform").value = "";
    showTab(button.dataset.tab);
  });

  let selectedId = null;
  let platforms = [];
  let page = 1;
  let pageSize = 50;
  let total = 0;
  let debounceTimer = 0;

  function params() {
    const q = new URLSearchParams();
    const map = {
      platform: "d-platform",
      year: "d-year",
      month: "d-month",
      country: "d-country",
      state: "d-state",
      city: "d-city",
      tech: "d-tech",
      title: "d-title",
      q: "d-q",
      verification: "d-verification",
      contact: "d-contact",
    };
    for (const [key, id] of Object.entries(map)) {
      const value = el(id).value.trim();
      if (value) q.set(key, value);
    }
    for (const key of ["email", "github", "gitlab", "linkedin", "portfolio", "freelance", "contract"]) {
      if (el("d-" + key).checked) q.set(key, "1");
    }
    q.set("page", String(page));
    q.set("pageSize", String(pageSize));
    return q;
  }

  function scheduleDiscovery() {
    page = 1;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => loadDiscovery(), 250);
  }

  async function loadPlatforms() {
    const res = await fetch("/api/platforms");
    if (!res.ok) return;
    platforms = (await res.json()).platforms || [];
    const select = el("d-platform");
    const current = select.value;
    select.replaceChildren(new Option("All platforms", ""));
    for (const platform of platforms) select.append(new Option(platform.label, platform.id));
    select.value = current;
    const year = el("d-year");
    if (year.options.length <= 1) {
      const y = new Date().getUTCFullYear();
      for (let i = 0; i < 5; i++) year.append(new Option(String(y - i), String(y - i)));
    }
    renderFetchPlatforms();
  }

  function renderFetchPlatforms() {
    const root = el("f-platforms");
    const previous = new Map([...root.querySelectorAll("input[data-platform]")].map((node) => [node.dataset.platform, node.checked]));
    root.replaceChildren();
    for (const platform of platforms) {
      const card = document.createElement("label");
      card.className = "platform-card";
      const checked = previous.has(platform.id) ? previous.get(platform.id) : platform.enabled;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.platform = platform.id;
      input.checked = Boolean(checked);
      const wrap = document.createElement("div");
      wrap.className = "platform-card-copy";
      const strong = document.createElement("strong");
      strong.textContent = platform.label;
      const small = document.createElement("small");
      small.id = "fp-" + platform.id;
      small.textContent = "Idle";
      wrap.append(strong, small);
      card.append(input, wrap);
      root.append(card);
    }
  }

  async function loadDiscovery() {
    const res = await fetch("/api/candidates?" + params().toString());
    const data = res.ok ? await res.json() : { rows: [], total: 0, page: 1, pageSize };
    total = data.total || 0;
    page = data.page || page;
    pageSize = data.pageSize || pageSize;
    const rowsEl = el("d-rows");
    rowsEl.replaceChildren();
    el("d-empty").hidden = data.rows.length > 0;
    const from = total ? (page - 1) * pageSize + 1 : 0;
    const to = Math.min(page * pageSize, total);
    el("d-count").textContent = total ? from + "–" + to + " of " + total : "0 results";
    el("d-prev").disabled = page <= 1;
    el("d-next").disabled = page * pageSize >= total;
    for (const row of data.rows) {
      const tr = document.createElement("tr");
      tr.dataset.id = row.id;
      if (Number(row.id) === selectedId) tr.classList.add("selected");
      const cells = [
        row.id,
        row.full_name || row.username || "—",
        row.platforms || "",
        [row.city, row.state, row.country].filter(Boolean).join(", ") || row.location_class || "",
        row.primary_stack || "",
        row.emails || "",
        row.verification_status || "",
        row.contact_status || "",
      ];
      for (const value of cells) {
        const td = document.createElement("td");
        td.textContent = value == null ? "" : String(value);
        tr.append(td);
      }
      tr.onclick = () => openDetail(row.id);
      rowsEl.append(tr);
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  async function openDetail(id, opts = {}) {
    selectedId = Number(id);
    const res = await fetch("/api/candidates/" + id);
    if (!res.ok) return;
    const data = await res.json();
    const person = data.person;
    el("d-detail").hidden = false;
    if (!opts.keepNotes) el("d-notes").value = "";
    const verificationHtml =
      (data.verification || []).length > 0
        ? (data.verification || [])
            .map((v) => "<p><strong>" + escapeHtml(v.check_name) + "</strong> · " + escapeHtml(v.status) + "<br>" + escapeHtml(v.evidence) + "</p>")
            .join("")
        : "<p>No verification checks yet.</p>";
    const body = el("d-detail-body");
    body.innerHTML =
      "<h2>" +
      escapeHtml(person.full_name || person.username || "Candidate #" + person.id) +
      "</h2>" +
      "<p>" +
      escapeHtml(person.headline || person.job_title || "") +
      "</p>" +
      field("Location", [person.city, person.state, person.country, person.location_class].filter(Boolean).join(" · ")) +
      field("Stack", person.primary_stack) +
      field(
        "Availability",
        ["freelance", "contract", "full_time", "part_time", "remote"].filter((k) => person[k]).join(", "),
      ) +
      field("GitHub", person.github_url) +
      field("GitLab", person.gitlab_url) +
      field("LinkedIn", person.linkedin_url) +
      field("Portfolio", person.portfolio_url) +
      field("Resume", person.resume_url) +
      field("Emails", (data.contacts || []).map((c) => c.email).join(", ")) +
      field("Verification", person.verification_status) +
      field("Contact", person.contact_status) +
      "<h3>Sources</h3>" +
      ((data.sources || [])
        .map(
          (s) =>
            "<article class=\"source\"><a href=\"" +
            escapeHtml(s.source_url) +
            "\" target=\"_blank\" rel=\"noopener noreferrer\">" +
            escapeHtml(s.platform + " · " + s.external_id) +
            "</a><pre>" +
            escapeHtml((s.body || "").slice(0, 2500)) +
            "</pre></article>",
        )
        .join("") || "<p>No sources.</p>") +
      "<h3>Verification evidence</h3>" +
      verificationHtml;

    el("d-open-source").onclick = () => data.sources?.[0]?.source_url && window.open(data.sources[0].source_url, "_blank", "noopener,noreferrer");
    el("d-open-github").onclick = () => person.github_url && window.open("https://" + String(person.github_url).replace(/^https?:\/\//, ""), "_blank", "noopener,noreferrer");
    el("d-open-linkedin").onclick = () => person.linkedin_url && window.open("https://" + String(person.linkedin_url).replace(/^https?:\/\//, ""), "_blank", "noopener,noreferrer");
    el("d-copy-email").onclick = async () => {
      const email = data.contacts?.[0]?.email;
      if (!email) return;
      await navigator.clipboard.writeText(email);
    };
    el("d-verify").onclick = async () => {
      el("d-verify").disabled = true;
      try {
        await fetch("/api/candidates/" + id + "/verify", { method: "POST" });
        await openDetail(id, { keepNotes: true });
        await loadDiscovery();
      } finally {
        el("d-verify").disabled = false;
      }
    };
    el("d-reviewed").onclick = async () => {
      await patchStatus(id, { contact_status: "reviewed" });
    };
    el("d-contacted").onclick = async () => {
      await patchStatus(id, { contact_status: "contacted" });
    };
    el("d-dnc").onclick = async () => {
      await patchStatus(id, { do_not_contact: 1 });
    };
    el("d-save-notes").onclick = async () => {
      const note = el("d-notes").value.trim();
      if (!note) return;
      await fetch("/api/candidates/" + id + "/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note }),
      });
      el("d-notes").value = "";
      await openDetail(id, { keepNotes: true });
    };
    for (const tr of document.querySelectorAll("#d-rows tr")) tr.classList.toggle("selected", Number(tr.dataset.id) === selectedId);
  }

  async function patchStatus(id, body) {
    await fetch("/api/candidates/" + id + "/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    await openDetail(id, { keepNotes: true });
    await loadDiscovery();
  }

  function field(label, value) {
    if (!value) return "";
    return "<p><span class=\"detail-label\">" + escapeHtml(label) + "</span><span>" + escapeHtml(value) + "</span></p>";
  }

  async function loadFetch() {
    const status = await (await fetch("/api/fetch/status")).json();
    for (const [id, info] of Object.entries(status.platforms || {})) {
      const node = el("fp-" + id);
      if (node) node.textContent = (info.phase || "idle") + (info.message ? " · " + info.message : "") + (info.saved != null ? " · saved " + info.saved : "");
    }
    const history = await (await fetch("/api/fetch/history")).json();
    const body = el("f-history");
    body.replaceChildren();
    for (const row of history.history || []) {
      const tr = document.createElement("tr");
      const cells = [row.id, row.platform, row.status, row.fetched, row.saved, row.started_at || "", row.finished_at || "", row.message || ""];
      for (const value of cells) {
        const td = document.createElement("td");
        td.textContent = value == null ? "" : String(value);
        tr.append(td);
      }
      body.append(tr);
    }
  }

  async function loadStats() {
    const data = await (await fetch("/api/statistics")).json();
    const cards = [
      ["Total unique", data.totalUnique],
      ["Newly discovered", data.newlyDiscovered],
      ["US-based", data.usBased],
      ["With email", data.withEmail],
      ["With GitHub", data.withGithub],
      ["With LinkedIn", data.withLinkedin],
      ["Freelancers", data.freelancers],
      ["Repeated", data.repeated],
    ];
    el("s-cards").replaceChildren(
      ...cards.map(([label, value]) => {
        const card = document.createElement("div");
        card.className = "stat-card";
        const strong = document.createElement("strong");
        strong.textContent = String(value);
        const span = document.createElement("span");
        span.textContent = label;
        card.append(strong, span);
        return card;
      }),
    );
    el("s-platforms").replaceChildren(
      ...((data.byPlatform || []).length
        ? (data.byPlatform || []).map((row) => {
            const div = document.createElement("div");
            div.textContent = row.platform + ": " + row.n;
            return div;
          })
        : [Object.assign(document.createElement("div"), { textContent: "No platform data yet." })]),
    );
    el("s-sync").replaceChildren(
      ...((data.lastSync || []).length
        ? (data.lastSync || []).map((row) => {
            const div = document.createElement("div");
            div.textContent = row.platform + " · " + row.status + " · saved " + row.saved + " · " + (row.finished_at || "");
            return div;
          })
        : [Object.assign(document.createElement("div"), { textContent: "No sync history yet." })]),
    );
  }

  el("d-refresh").onclick = () => loadDiscovery();
  el("d-prev").onclick = () => {
    if (page > 1) {
      page -= 1;
      loadDiscovery();
    }
  };
  el("d-next").onclick = () => {
    if (page * pageSize < total) {
      page += 1;
      loadDiscovery();
    }
  };
  for (const id of ["d-platform", "d-year", "d-month", "d-verification", "d-contact"]) el(id).onchange = () => scheduleDiscovery();
  for (const id of ["d-country", "d-state", "d-city", "d-tech", "d-title", "d-q"]) el(id).oninput = () => scheduleDiscovery();
  for (const id of ["d-email", "d-github", "d-gitlab", "d-linkedin", "d-portfolio", "d-freelance", "d-contract"]) el(id).onchange = () => scheduleDiscovery();

  el("d-export-csv").onclick = () => {
    window.location.href = "/api/export/csv?" + params().toString();
  };
  el("d-export-json").onclick = () => {
    window.location.href = "/api/export/json?" + params().toString();
  };

  el("f-all").onclick = async () => {
    const res = await fetch("/api/fetch/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(body.error || "Could not start fetch");
      return;
    }
    pollFetch();
  };
  el("f-selected").onclick = async () => {
    const selected = [...document.querySelectorAll("#f-platforms input:checked")].map((node) => node.dataset.platform);
    if (!selected.length) {
      alert("Select at least one platform");
      return;
    }
    const res = await fetch("/api/fetch/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platforms: selected }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(body.error || "Could not start fetch");
      return;
    }
    pollFetch();
  };
  el("f-stop").onclick = async () => {
    await fetch("/api/fetch/stop", { method: "POST" });
    loadFetch();
  };
  el("f-refresh").onclick = () => loadFetch();

  let pollTimer = null;
  function pollFetch() {
    loadFetch();
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      const status = await (await fetch("/api/fetch/status")).json();
      loadFetch();
      if (!status.running) clearInterval(pollTimer);
    }, 2000);
  }

  window.addEventListener("popstate", () => {
    const route = routeFromPath(location.pathname);
    if (!route) return;
    if (route.platform && el("d-platform")) el("d-platform").value = route.platform;
    showTab(route.tab, { push: false });
  });

  el("d-platform")?.addEventListener("change", () => {
    if (document.querySelector('[data-panel="discovery"]')?.classList.contains("active")) syncTabUrl("discovery");
  });

  loadPlatforms().then(() => {
    const route = routeFromPath(location.pathname);
    let tab = "review";
    try {
      tab = localStorage.getItem("scout-tab") || "review";
    } catch (e) {}
    if (route) tab = route.tab;
    if (route?.platform && el("d-platform")) el("d-platform").value = route.platform;
    if (!["review", "discovery", "substack", "jobicy", "formation", "manual", "fetch", "stats"].includes(tab)) tab = "review";
    showTab(tab, { push: Boolean(route) });
  });
})();
