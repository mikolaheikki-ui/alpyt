import { getAllRecords, replaceAllRecords } from "./db.js";
import { fetchCollection } from "./discogs.js";

const state = {
  records: [],
  token: "",
  view: "library",
  search: "",
  genre: "",
  format: "",
  decade: "",
  sort: "added",
  toastTimer: 0
};

const $ = (selector) => document.querySelector(selector);
const setText = (selector, value) => {
  const el = $(selector);
  if (el) {
    el.textContent = value;
  } else {
    console.warn(`Missing HTML element: ${selector}`);
  }
};

const recordGrid = $("#record-grid");
const emptyState = $("#empty-state");
const connectDialog = $("#connect-dialog");
const recordDialog = $("#record-dialog");
const connectForm = $("#connect-form");
const connectError = $("#connect-error");
const syncButton = $("#sync-button");
const connectSubmit = $("#connect-submit");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "'"
  })[character]);
}

function safeCoverUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => toast.classList.remove("show"), 3600);
}

function setBusy(isBusy, message = "Sync Discogs") {
  if (syncButton) {
    syncButton.disabled = isBusy;
    const span = syncButton.querySelector("span");
    if (span) span.textContent = isBusy ? message : "Sync Discogs";
  }
  if (connectSubmit) {
    connectSubmit.disabled = isBusy;
    connectSubmit.innerHTML = isBusy ? `${escapeHtml(message)}…` : 'Verify &amp; sync collection <span aria-hidden="true">↗</span>';
  }
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function getGenres(record) {
  return Array.isArray(record.genres) ? record.genres : [];
}

function populateFilters() {
  const genres = uniqueSorted(state.records.flatMap(getGenres));
  const formats = uniqueSorted(state.records.map((record) => record.format));
  const decades = uniqueSorted(state.records.map((record) => {
    const year = Number.parseInt(record.year, 10);
    return Number.isFinite(year) ? `${Math.floor(year / 10) * 10}s` : "";
  })).sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10));

  fillSelect($("#genre-filter"), "All genres & styles", genres, state.genre);
  fillSelect($("#format-filter"), "All formats", formats, state.format);
  fillSelect($("#decade-filter"), "Any decade", decades, state.decade);
}

function fillSelect(select, firstLabel, values, current) {
  if (!select) return;
  select.innerHTML = `<option value="">${escapeHtml(firstLabel)}</option>${values.map((value) =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}`;
  select.value = values.includes(current) ? current : "";
}

function filteredRecords() {
  const needle = state.search.trim().toLocaleLowerCase();
  const filtered = state.records.filter((record) => {
    const searchable = [
      record.title, record.artist, record.label, record.catalogNumber,
      record.year, record.country, record.format, ...getGenres(record)
    ].join(" ").toLocaleLowerCase();
    const year = Number.parseInt(record.year, 10);
    const matchesDecade = !state.decade || (Number.isFinite(year) && `${Math.floor(year / 10) * 10}s` === state.decade);
    return (!needle || searchable.includes(needle))
      && (!state.genre || getGenres(record).includes(state.genre))
      && (!state.format || record.format === state.format)
      && matchesDecade;
  });

  const compareText = (a, b, field) => String(a[field] || "").localeCompare(String(b[field] || ""), undefined, { sensitivity: "base" });
  return filtered.sort((a, b) => {
    if (state.sort === "artist") return compareText(a, b, "artist") || compareText(a, b, "title");
    if (state.sort === "title") return compareText(a, b, "title");
    if (state.sort === "year-new") return (Number(b.year) || 0) - (Number(a.year) || 0);
    if (state.sort === "year-old") return (Number(a.year) || 0) - (Number(b.year) || 0);
    return String(b.added || "").localeCompare(String(a.added || ""));
  });
}

function placeholderClass(record) {
  const sum = [...String(record.id || record.title)].reduce((total, character) => total + character.charCodeAt(0), 0);
  return `palette-${sum % 5}`;
}

function coverMarkup(record, className = "") {
  const url = safeCoverUrl(record.cover);
  if (url) return `<img class="${escapeHtml(className)}" src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return `<div class="cover-placeholder ${placeholderClass(record)}" aria-hidden="true"><span><i></i></span></div>`;
}

function renderRecord(record) {
  const genre = getGenres(record)[0] || "Uncategorized";
  return `<article class="record-card" role="button" tabindex="0" data-record-id="${escapeHtml(record.id)}" aria-label="${escapeHtml(`${record.artist} — ${record.title}`)}">
    <div class="cover-wrap">${coverMarkup(record)}<div class="cover-overlay"><span>${escapeHtml(record.year || "YEAR —")}</span><span>◉ ${escapeHtml(record.format?.split(/[·,]/)[0] || "LP")}</span></div></div>
    <div class="record-info"><div class="record-artist">${escapeHtml(record.artist)}</div><h3 class="record-title">${escapeHtml(record.title)}</h3>
      <div class="record-meta"><span>${escapeHtml(record.label || "Independent")}</span><span class="genre-tag">${escapeHtml(genre)}</span></div></div>
  </article>`;
}

function renderLibrary() {
  const filtered = filteredRecords();
  const hasRecords = state.records.length > 0;
  if (recordGrid) {
    recordGrid.innerHTML = filtered.map(renderRecord).join("");
    recordGrid.hidden = filtered.length === 0;
  }
  if (emptyState) {
    emptyState.classList.toggle("visible", filtered.length === 0);
    emptyState.classList.toggle("is-filtered", hasRecords);

    if (filtered.length === 0 && hasRecords) {
      emptyState.innerHTML = `<div class="empty-illustration" aria-hidden="true"><div class="empty-record"><i></i></div><span>♪</span></div>
        <p class="eyebrow">NO MATCHES IN THIS CRATE</p><h3>Try another search.</h3>
        <p>Nothing matches those filters. Clear them to get back to the full collection.</p>
        <div class="empty-actions"><button class="button button-outline" id="empty-clear" type="button">Clear filters</button></div>`;
      $("#empty-clear")?.addEventListener("click", clearFilters);
    } else if (!hasRecords) {
      emptyState.innerHTML = `<div class="empty-illustration" aria-hidden="true"><div class="empty-record"><i></i></div><span>♪</span></div>
        <p class="eyebrow">THE FIRST SPIN</p><h3>Your collection starts here.</h3>
        <p>Connect your Discogs collection to bring your records into one easy-to-search library. Your music stays right here on this device.</p>
        <div class="empty-actions"><button class="button button-dark" id="empty-connect" type="button">Connect Discogs <span aria-hidden="true">↗</span></button></div>`;
      $("#empty-connect")?.addEventListener("click", openConnectDialog);
    }
  }

  setText("#stat-records", state.records.length.toLocaleString());
  setText("#nav-count", state.records.length.toLocaleString());
  setText("#heading-count", state.records.length.toLocaleString());
  setText("#stat-genres", uniqueSorted(state.records.flatMap(getGenres)).length.toLocaleString());
  setText("#stat-formats", uniqueSorted(state.records.map((record) => record.format)).length.toLocaleString());
  setText("#results-summary", hasRecords
    ? `Showing ${filtered.length.toLocaleString()} of ${state.records.length.toLocaleString()} records`
    : "Your library is ready when you are.");

  const clearBtn = $("#clear-filters");
  if (clearBtn) {
    clearBtn.hidden = !(state.search || state.genre || state.format || state.decade);
  }
  populateFilters();
  renderInsights();
}

function renderBars(target, entries, total, emptyMessage) {
  const container = $(target);
  if (!container) return;
  if (!entries.length) {
    container.innerHTML = `<p class="bar-label">${escapeHtml(emptyMessage)}</p>`;
    return;
  }
  const max = Math.max(...entries.map(([, count]) => count), 1);
  container.innerHTML = entries.map(([label, count]) => `<div class="bar-row">
    <span class="bar-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
    <span class="bar-track"><span class="bar-fill" style="display:block;width:${Math.max(4, Math.round(count / max * 100))}%"></span></span>
    <span class="bar-count">${count}</span></div>`).join("");
}

function countEntries(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function renderInsights() {
  const records = state.records;
  const genres = countEntries(records.flatMap(getGenres)).slice(0, 8);
  const decades = countEntries(records.map((record) => {
    const year = Number.parseInt(record.year, 10);
    return Number.isFinite(year) ? `${Math.floor(year / 10) * 10}s` : "";
  })).sort((a, b) => Number.parseInt(a[0], 10) - Number.parseInt(b[0], 10));
  const formats = countEntries(records.map((record) => record.format || "Unknown format"));
  const artistCount = uniqueSorted(records.flatMap((record) => String(record.artist || "").split(/,\s*/))).filter(Boolean).length;
  const years = records.map((record) => Number.parseInt(record.year, 10)).filter(Number.isFinite);

  setText("#insight-total", records.length.toLocaleString());
  setText("#insight-artists", artistCount.toLocaleString());
  setText("#insight-years", years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "—");
  renderBars("#genre-chart", genres, records.length, "Sync your collection to see your genres.");
  renderBars("#decade-chart", decades, records.length, "Your release years will appear here.");
  renderBars("#format-chart", formats, records.length, "Your formats will appear here.");

  const insightsEmpty = $("#insights-empty");
  if (insightsEmpty) insightsEmpty.hidden = records.length > 0;

  const insightsSummary = $(".insights-summary");
  if (insightsSummary) insightsSummary.hidden = records.length === 0;

  document.querySelectorAll(".insights-panels").forEach((panel) => {
    panel.hidden = records.length === 0;
  });
}

function openConnectDialog() {
  if (connectError) {
    connectError.hidden = true;
    connectError.textContent = "";
  }
  connectDialog?.showModal();
  $("#discogs-token")?.focus();
}

async function syncWithDiscogs(username, token) {
  state.token = token;
  if (connectError) connectError.hidden = true;
  setBusy(true, "Verifying");
  let synced = false;
  try {
    const records = await fetchCollection(username, token, (page, pages, total) => {
      const progress = total ? `${total} records` : `Page ${page} of ${pages}`;
      setBusy(true, progress);
    });
    await replaceAllRecords(records);
    state.records = records;
    synced = true;

    setText("#profile-copy strong", username);
    const profileStatus = $(".profile-status");
    if (profileStatus) {
      profileStatus.classList.add("connected");
      profileStatus.setAttribute("aria-label", "Discogs connected");
    }

    connectDialog?.close();
    connectForm?.reset();
    const usernameInput = $("#discogs-username");
    if (usernameInput) usernameInput.value = username;

    render();
    showToast(`Synced ${records.length.toLocaleString()} records from Discogs.`);
  } catch (error) {
    if (connectError) {
      connectError.textContent = error instanceof Error ? error.message : "The Discogs sync failed. Please try again.";
      connectError.hidden = false;
    }
  } finally {
    if (!synced) state.token = "";
    setBusy(false);
  }
}

function render() {
  renderLibrary();
  document.querySelectorAll("[data-view]").forEach((button) => {
    const isActive = button.dataset.view === state.view;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-current", isActive ? "page" : "false");
  });
  const libraryView = $("#library-view");
  const insightsView = $("#insights-view");
  if (libraryView) libraryView.hidden = state.view !== "library";
  if (insightsView) insightsView.hidden = state.view !== "insights";
}

function clearFilters() {
  state.search = "";
  state.genre = "";
  state.format = "";
  state.decade = "";
  const searchInput = $("#search-input");
  if (searchInput) searchInput.value = "";
  renderLibrary();
}

function buildElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

async function openRecord(recordId) {
  const record = state.records.find((item) => String(item.id) === recordId);
  if (!record || !recordDialog) return;

  recordDialog.replaceChildren();
  const detail = buildElement("div", "record-detail");

  const closeBtn = buildElement("button", "dialog-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.addEventListener("click", () => recordDialog.close());

  const detailCover = buildElement("div", "detail-cover");
  const cover = safeCoverUrl(record.cover);
  if (cover) {
    const img = document.createElement("img");
    img.src = cover;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    detailCover.appendChild(img);
  } else {
    const placeholder = buildElement("div", `cover-placeholder ${placeholderClass(record)}`);
    const span = document.createElement("span");
    span.appendChild(document.createElement("i"));
    placeholder.appendChild(span);
    detailCover.appendChild(placeholder);
  }

  const copy = buildElement("div", "detail-copy");
  copy.appendChild(buildElement("div", "eyebrow", "FROM YOUR COLLECTION"));

  const heading = buildElement("h2", "", record.title);
  heading.id = "record-dialog-title";
  copy.appendChild(heading);
  copy.appendChild(buildElement("p", "detail-artist", record.artist));

  const factsWrap = buildElement("div", "detail-facts");
  const facts = [
    ["Year", record.year || "Not listed"],
    ["Format", record.format || "Not listed"],
    ["Label", record.label || "Not listed"],
    ["Catalog no.", record.catalogNumber || "Not listed"],
    ["Genre & style", getGenres(record).join(", ") || "Not listed"],
    ["Country", record.country || "Not listed"],
    ["Discogs rating", record.rating ? `${record.rating} / 5` : "Not rated"]
  ];
  for (const [label, value] of facts) {
    const row = buildElement("div", "detail-fact");
    row.appendChild(buildElement("span", "", label));
    row.appendChild(buildElement("span", "", value));
    factsWrap.appendChild(row);
  }
  copy.appendChild(factsWrap);

  const actions = buildElement("div", "detail-actions");
  if (record.discogsUrl) {
    const link = buildElement("a", "detail-link", "View on Discogs ↗");
    link.href = record.discogsUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    actions.appendChild(link);
  }
  copy.appendChild(actions);

  detail.append(closeBtn, detailCover, copy);
  recordDialog.appendChild(detail);
  recordDialog.showModal();
}

function bindEvents() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
  $("#mobile-connect")?.addEventListener("click", openConnectDialog);
  $("#connect-button")?.addEventListener("click", openConnectDialog);
  $("#empty-connect")?.addEventListener("click", openConnectDialog);
  $("#insights-connect")?.addEventListener("click", openConnectDialog);
  $("#collection-connect")?.addEventListener("click", openConnectDialog);
  $("#sync-button")?.addEventListener("click", () => {
    const username = $("#discogs-username")?.value.trim() || "";
    if (state.token && username) void syncWithDiscogs(username, state.token);
    else openConnectDialog();
  });
  connectForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const username = $("#discogs-username")?.value.trim() || "";
    const token = $("#discogs-token")?.value.trim() || "";
    if (username && token) void syncWithDiscogs(username, token);
  });
  $("#search-input")?.addEventListener("input", (event) => {
    state.search = event.target.value;
    renderLibrary();
  });
  $("#genre-filter")?.addEventListener("change", (event) => { state.genre = event.target.value; renderLibrary(); });
  $("#format-filter")?.addEventListener("change", (event) => { state.format = event.target.value; renderLibrary(); });
  $("#decade-filter")?.addEventListener("change", (event) => { state.decade = event.target.value; renderLibrary(); });
  $("#sort-select")?.addEventListener("change", (event) => { state.sort = event.target.value; renderLibrary(); });
  $("#clear-filters")?.addEventListener("click", clearFilters);
  recordGrid?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-record-id]");
    if (card) void openRecord(card.dataset.recordId);
  });
  recordGrid?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest("[data-record-id]");
    if (card) {
      event.preventDefault();
      void openRecord(card.dataset.recordId);
    }
  });
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog")?.close());
  });
  [connectDialog, recordDialog].filter(Boolean).forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      $("#search-input")?.focus();
    }
  });
}

async function init() {
  bindEvents();
  try {
    state.records = await getAllRecords();
    render();
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not open the local library.");
  }
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => {
      console.error("Offline support could not be enabled:", error);
    });
  }
}

void init();

