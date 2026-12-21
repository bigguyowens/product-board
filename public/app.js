const STATUSES = [
  { id: "created", name: "Created", empty: "Nothing new. Add a story." },
  { id: "in_progress", name: "In Progress", empty: "Nothing in flight." },
  { id: "qa", name: "QA", empty: "Nothing waiting on QA." },
  { id: "deployed", name: "Deployed", empty: "Nothing shipped yet." },
];
const PRIORITIES = ["low", "medium", "high", "critical"];
const BARS = { low: "■□□□", medium: "■■□□", high: "■■■□", critical: "■■■■" };
const statusName = (id) => STATUSES.find((s) => s.id === id)?.name ?? id;

const state = {
  me: null,
  people: [],
  stories: [],
  q: "",
  mine: false,
  openId: null, // story id, "new", or null
  detail: null,
  drag: null,
};

// ---------- tiny helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}
const $ = (s) => document.querySelector(s);

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "content-type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (isErr ? " err" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

const initials = (nameOrEmail) => {
  const parts = nameOrEmail.split("@")[0].split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
};
const personName = (email) => state.people.find((p) => p.email === email)?.name ?? email;

function ago(iso) {
  const s = Math.max(1, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 14) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// ---------- filtering ----------
function matches(s) {
  if (state.mine && s.assignee !== state.me.email) return false;
  const q = state.q.trim().toLowerCase();
  if (!q) return true;
  const hay = [s.key, s.title, s.description, s.labels.join(" "), s.assignee ? personName(s.assignee) : "", s.priority, s.type, statusName(s.status)]
    .join(" ")
    .toLowerCase();
  return q.split(/\s+/).every((t) => hay.includes(t));
}

// ---------- board ----------
function renderBoard() {
  const board = $("#board");
  board.replaceChildren();
  for (const lane of STATUSES) {
    const cards = state.stories.filter((s) => s.status === lane.id && matches(s)).sort((a, b) => a.position - b.position);
    const body = h("div", { class: "lane-body", "data-status": lane.id });
    if (!cards.length) {
      body.append(h("div", { class: "empty" }, state.q || state.mine ? "No matches" : lane.empty));
    }
    for (const s of cards) body.append(renderCard(s));
    const el = h(
      "section",
      { class: "lane", "data-status": lane.id },
      h("header", { class: "lane-head" }, h("div", {}, h("span", { class: "num" }, "0" + (STATUSES.indexOf(lane) + 1)), h("h2", {}, lane.name)), h("div", { class: "count" }, String(cards.length))),
      body
    );
    wireDropZone(el, body, lane.id);
    board.append(el);
  }
}

function renderCard(s) {
  const idx = STATUSES.findIndex((x) => x.id === s.status);
  const next = STATUSES[idx + 1];
  const card = h(
    "article",
    { class: "card", "data-type": s.type, draggable: "true", tabindex: "0", "data-id": s.id, role: "button", "aria-label": `${s.key} ${s.title}` },
    h("div", { class: "card-top" }, h("span", { class: "key" }, s.key, s.type === "bug" ? h("span", { class: "bug-tag" }, "BUG") : null), h("span", { class: "pri", "data-p": s.priority }, `${BARS[s.priority]} ${s.priority}`)),
    h("h3", {}, s.title),
    s.labels.length ? h("div", { class: "labels" }, s.labels.map((l) => h("span", { class: "label" }, l))) : null,
    h(
      "div",
      { class: "card-foot" },
      s.assignee
        ? h("span", { class: "avatar", title: personName(s.assignee) }, initials(personName(s.assignee)))
        : h("span", { class: "avatar none", title: "Unassigned" }, "–"),
      s.commentCount ? h("span", {}, `${s.commentCount} cmt`) : null,
      h("span", { class: "spacer" }),
      next
        ? h("button", {
            class: "advance",
            title: `Move to ${next.name}`,
            "aria-label": `Move to ${next.name}`,
            text: "›",
            onclick: (e) => { e.stopPropagation(); moveStory(s.id, next.id, null); },
          })
        : null
    )
  );
  card.addEventListener("click", () => openStory(s.id));
  card.addEventListener("keydown", (e) => { if (e.key === "Enter") openStory(s.id); });
  card.addEventListener("dragstart", (e) => {
    state.drag = s.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(s.id));
    requestAnimationFrame(() => card.classList.add("dragging"));
  });
  card.addEventListener("dragend", () => {
    state.drag = null;
    card.classList.remove("dragging");
    clearDropMarks();
  });
  return card;
}

function clearDropMarks() {
  document.querySelectorAll(".drop-before").forEach((c) => c.classList.remove("drop-before"));
  document.querySelectorAll(".lane.over").forEach((l) => l.classList.remove("over"));
}

function beforeTarget(body, y) {
  const cards = [...body.querySelectorAll(".card:not(.dragging)")];
  return cards.find((c) => {
    const r = c.getBoundingClientRect();
    return y < r.top + r.height / 2;
  });
}

function wireDropZone(lane, body, status) {
  lane.addEventListener("dragover", (e) => {
    if (state.drag == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    clearDropMarks();
    lane.classList.add("over");
    beforeTarget(body, e.clientY)?.classList.add("drop-before");
  });
  lane.addEventListener("dragleave", (e) => {
    if (!lane.contains(e.relatedTarget)) lane.classList.remove("over");
  });
  lane.addEventListener("drop", (e) => {
    e.preventDefault();
    const id = state.drag;
    const target = beforeTarget(body, e.clientY);
    const beforeId = target ? Number(target.dataset.id) : null;
    clearDropMarks();
    if (id != null) moveStory(id, status, beforeId);
  });
}

// local twin of the server's position maths so the card lands instantly
function localPosition(status, beforeId, selfId) {
  const lane = state.stories.filter((s) => s.status === status && s.id !== selfId).sort((a, b) => a.position - b.position);
  const i = beforeId ? lane.findIndex((s) => s.id === beforeId) : -1;
  if (i === -1) return (lane.at(-1)?.position ?? 0) + 1024;
  return i === 0 ? lane[0].position - 1024 : (lane[i - 1].position + lane[i].position) / 2;
}

async function moveStory(id, status, beforeId) {
  const s = state.stories.find((x) => x.id === id);
  if (!s) return;
  const prev = { status: s.status, position: s.position };
  s.position = localPosition(status, beforeId, id);
  s.status = status;
  renderBoard();
  try {
    const saved = await api(`/api/stories/${id}`, { method: "PATCH", body: { status, beforeId } });
    Object.assign(s, saved);
    if (prev.status !== status) toast(`${s.key} → ${statusName(status)}`);
    if (state.openId === id) openStory(id, true);
  } catch (err) {
    Object.assign(s, prev);
    toast(err.message, true);
  }
  renderBoard();
}

// ---------- drawer ----------
const drawer = $("#drawer");
const scrim = $("#scrim");

function showDrawer(content) {
  $("#drawer-inner").replaceChildren(content);
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  scrim.hidden = false;
}
function closeDrawer() {
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  scrim.hidden = true;
  state.openId = null;
  state.detail = null;
  if (location.hash) history.replaceState(null, "", location.pathname);
}
scrim.addEventListener("click", closeDrawer);

function personSelect(value, onchange) {
  return h(
    "select",
    { onchange: (e) => onchange(e.target.value || null) },
    h("option", { value: "" }, "Unassigned"),
    state.people.map((p) => h("option", { value: p.email, selected: p.email === value }, p.name))
  );
}
function prioritySelect(value, onchange) {
  return h(
    "select",
    { onchange: (e) => onchange(e.target.value) },
    PRIORITIES.map((p) => h("option", { value: p, selected: p === value }, p[0].toUpperCase() + p.slice(1)))
  );
}
function typePills(value, onchange) {
  return h(
    "div",
    { class: "type-pills", role: "group", "aria-label": "Type" },
    [["story", "Story"], ["bug", "Bug"]].map(([id, name]) =>
      h("button", { type: "button", "data-t": id, "aria-pressed": String(id === value), onclick: () => onchange(id) }, name)
    )
  );
}
function statusPills(value, onchange) {
  return h(
    "div",
    { class: "status-pills", role: "group", "aria-label": "Status" },
    STATUSES.map((s) =>
      h("button", { type: "button", "data-s": s.id, "aria-pressed": String(s.id === value), onclick: () => onchange(s.id) }, s.name)
    )
  );
}
const parseLabels = (str) => str.split(",").map((l) => l.trim()).filter(Boolean);

function autoGrow(ta) {
  ta.style.height = "auto";
  ta.style.height = ta.scrollHeight + 4 + "px";
}

async function openStory(id, keepScroll = false) {
  state.openId = id;
  const scroll = drawer.scrollTop;
  try {
    const d = await api(`/api/stories/${id}`);
    if (state.openId !== id) return;
    state.detail = d;
    showDrawer(renderDetail(d));
    history.replaceState(null, "", `#${d.key}`);
    drawer.scrollTop = keepScroll ? scroll : 0;
  } catch (err) {
    toast(err.message, true);
    closeDrawer();
  }
}

async function patch(id, body) {
  try {
    const saved = await api(`/api/stories/${id}`, { method: "PATCH", body });
    const i = state.stories.findIndex((s) => s.id === id);
    if (i !== -1) state.stories[i] = { ...state.stories[i], ...saved };
    renderBoard();
    return saved;
  } catch (err) {
    toast(err.message, true);
  }
}

function renderDetail(d) {
  const title = h("textarea", { class: "d-title", rows: "1", maxlength: "200", "aria-label": "Title" });
  title.value = d.title;
  title.addEventListener("input", () => autoGrow(title));
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } });
  title.addEventListener("blur", async () => {
    const v = title.value.trim();
    if (!v) { title.value = d.title; return; }
    if (v !== d.title) { await patch(d.id, { title: v }); d.title = v; }
  });

  const desc = h("textarea", { placeholder: "What needs to happen? Add acceptance criteria, links, context…" });
  desc.value = d.description;
  desc.addEventListener("blur", async () => {
    if (desc.value !== d.description) { await patch(d.id, { description: desc.value }); d.description = desc.value; }
  });

  const labels = h("input", { type: "text", placeholder: "bug, checkout, mobile", maxlength: "200" });
  labels.value = d.labels.join(", ");
  labels.addEventListener("blur", async () => {
    const next = parseLabels(labels.value);
    if (next.join() !== d.labels.join()) {
      const saved = await patch(d.id, { labels: next });
      if (saved) { d.labels = saved.labels; labels.value = saved.labels.join(", "); }
    }
  });

  const comment = h("textarea", { placeholder: "Add a comment…", maxlength: "5000" });
  const post = h("button", { class: "btn small primary", style: "margin-left:0", type: "button" }, "Post comment");
  post.addEventListener("click", async () => {
    const body = comment.value.trim();
    if (!body) return;
    post.disabled = true;
    try {
      await api(`/api/stories/${d.id}/comments`, { method: "POST", body: { body } });
      const s = state.stories.find((x) => x.id === d.id);
      if (s) s.commentCount += 1;
      renderBoard();
      await openStory(d.id, true);
    } catch (err) {
      toast(err.message, true);
      post.disabled = false;
    }
  });

  let armed = false;
  const del = h("button", { class: "btn small danger", type: "button" }, "Delete story");
  del.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      del.textContent = "Click again to delete for good";
      setTimeout(() => { armed = false; del.textContent = "Delete story"; }, 3500);
      return;
    }
    try {
      await api(`/api/stories/${d.id}`, { method: "DELETE" });
      state.stories = state.stories.filter((s) => s.id !== d.id);
      closeDrawer();
      renderBoard();
      toast(`${d.key} deleted`);
    } catch (err) { toast(err.message, true); }
  });

  const el = h(
    "div",
    {},
    h("div", { class: "d-head" }, h("span", { class: "d-key" }, d.key),
      h("span", { class: "key" }, `by ${personName(d.createdBy)} · ${ago(d.createdAt)}`),
      h("button", { class: "d-close", "aria-label": "Close", onclick: closeDrawer }, "×")),
    title,
    h("div", { class: "fields" },
      h("div", { class: "field wide" }, h("label", {}, "Type"), typePills(d.type, async (v) => { await patch(d.id, { type: v }); openStory(d.id, true); })),
      h("div", { class: "field wide" }, h("label", {}, "Status"), statusPills(d.status, (s) => moveStory(d.id, s, null))),
      h("div", { class: "field" }, h("label", {}, "Assignee"), personSelect(d.assignee, async (v) => { await patch(d.id, { assignee: v }); openStory(d.id, true); })),
      h("div", { class: "field" }, h("label", {}, "Priority"), prioritySelect(d.priority, async (v) => { await patch(d.id, { priority: v }); openStory(d.id, true); })),
      h("div", { class: "field wide" }, h("label", {}, "Labels (comma separated)"), labels),
      h("div", { class: "field wide" }, h("label", {}, "Description"), desc)
    ),
    h("div", { class: "section" }, h("div", { class: "section-title" }, `Comments (${d.comments.length})`),
      d.comments.map((c) => h("div", { class: "comment" }, h("div", { class: "who" }, personName(c.author), h("span", {}, ago(c.createdAt))), h("p", {}, c.body))),
      h("div", { class: "comment-form" }, comment, post)),
    h("div", { class: "section" }, h("div", { class: "section-title" }, "Activity"),
      h("ul", { class: "act" }, d.activity.map((a) => h("li", {}, activityText(a), h("time", {}, ago(a.createdAt)))))),
    h("div", { class: "d-actions" }, del)
  );
  requestAnimationFrame(() => autoGrow(title));
  return el;
}

function activityText(a) {
  const who = personName(a.actor);
  switch (a.type) {
    case "created": return `${who} created this ${a.detail}`;
    case "moved": return `${who} moved it ${a.detail}`;
    case "assigned": return `${who} assigned it to ${a.detail}`;
    case "type": return `${who} changed type ${a.detail}`;
    case "priority": return `${who} changed priority ${a.detail}`;
    case "edited": return `${who} edited ${a.detail}`;
    case "commented": return `${who} commented`;
    default: return `${who} ${a.type}`;
  }
}

// ---------- new story ----------
function openNew(defaultStatus = "created") {
  state.openId = "new";
  const draft = { title: "", description: "", status: defaultStatus, assignee: null, priority: "medium", type: "story", labels: [] };

  const title = h("textarea", { class: "d-title", rows: "1", maxlength: "200", placeholder: "What's the story?", "aria-label": "Title" });
  title.addEventListener("input", () => autoGrow(title));
  title.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); create.click(); } });
  const desc = h("textarea", { placeholder: "Context, acceptance criteria, links…" });
  const labels = h("input", { type: "text", placeholder: "bug, checkout, mobile", maxlength: "200" });
  const pills = h("div");
  const typeBox = h("div");
  const drawType = () => typeBox.replaceChildren(typePills(draft.type, (t) => { draft.type = t; drawType(); }));
  drawType();
  const drawPills = () => pills.replaceChildren(statusPills(draft.status, (s) => { draft.status = s; drawPills(); }));
  drawPills();

  const create = h("button", { class: "btn primary", style: "margin-left:0", type: "button" }, "Create story");
  create.addEventListener("click", async () => {
    draft.title = title.value.trim();
    if (!draft.title) { title.focus(); toast("Give it a title", true); return; }
    create.disabled = true;
    try {
      const s = await api("/api/stories", { method: "POST", body: { ...draft, description: desc.value, labels: parseLabels(labels.value) } });
      state.stories.push(s);
      closeDrawer();
      renderBoard();
      toast(`${s.key} created`);
    } catch (err) {
      toast(err.message, true);
      create.disabled = false;
    }
  });

  showDrawer(
    h("div", {},
      h("div", { class: "d-head" }, h("span", { class: "d-key" }, "NEW STORY"), h("button", { class: "d-close", "aria-label": "Close", onclick: closeDrawer }, "×")),
      title,
      h("div", { class: "fields" },
        h("div", { class: "field wide" }, h("label", {}, "Type"), typeBox),
        h("div", { class: "field wide" }, h("label", {}, "Status"), pills),
        h("div", { class: "field" }, h("label", {}, "Assignee"), personSelect(null, (v) => (draft.assignee = v))),
        h("div", { class: "field" }, h("label", {}, "Priority"), prioritySelect("medium", (v) => (draft.priority = v))),
        h("div", { class: "field wide" }, h("label", {}, "Labels (comma separated)"), labels),
        h("div", { class: "field wide" }, h("label", {}, "Description"), desc)
      ),
      h("div", { class: "d-actions" }, create, h("button", { class: "btn", type: "button", onclick: closeDrawer }, "Cancel"))
    )
  );
  title.focus();
}

// ---------- wiring ----------
const q = $("#q");
q.addEventListener("input", () => { state.q = q.value; renderBoard(); });
$("#mine").addEventListener("click", (e) => {
  state.mine = !state.mine;
  e.currentTarget.setAttribute("aria-pressed", String(state.mine));
  renderBoard();
});
$("#new").addEventListener("click", () => openNew());
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "/" && !typing) { e.preventDefault(); q.focus(); q.select(); }
  else if (e.key === "Escape") {
    if (drawer.classList.contains("open")) closeDrawer();
    else if (document.activeElement === q || q.value) { q.value = ""; state.q = ""; q.blur(); renderBoard(); }
  } else if (e.key.toLowerCase() === "n" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); openNew(); }
});

async function refresh() {
  if (document.hidden || state.drag != null) return;
  try {
    const stories = await api("/api/stories");
    if (JSON.stringify(stories) !== JSON.stringify(state.stories)) {
      state.stories = stories;
      renderBoard();
    }
  } catch {}
}

async function boot() {
  try {
    const [me, people, stories] = await Promise.all([api("/api/me"), api("/api/people"), api("/api/stories")]);
    state.me = me;
    state.people = people;
    state.stories = stories;
  } catch (err) {
    $("#board").replaceChildren(
      h("div", { class: "empty", style: "grid-column:1/-1" }, err.status === 403 ? "Your account isn't on the access list for this board." : `Couldn't load the board: ${err.message}`)
    );
    return;
  }
  const meEl = $("#me");
  meEl.textContent = initials(state.me.name);
  meEl.title = state.me.email;
  renderBoard();
  const hashKey = location.hash.slice(1);
  const m = hashKey.match(/-(\d+)$/);
  if (m) openStory(Number(m[1]));
  setInterval(refresh, 8000);
  document.addEventListener("visibilitychange", refresh);
}
boot();
