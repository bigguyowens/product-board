import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb, nameFromEmail, STATUSES, PRIORITIES, TYPES } from "./db.js";
import { makeAuth } from "./auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

const KEY_PREFIX = env.KEY_PREFIX || "PRD";
const db = openDb(env.DB_PATH || path.join(here, "..", "data", "board.db"));
const auth = makeAuth(env);

const app = Fastify({ logger: { level: env.LOG_LEVEL || "info" }, bodyLimit: 256 * 1024 });

const now = () => new Date().toISOString();
const STATUS_LABEL = { created: "Created", in_progress: "In Progress", qa: "QA", deployed: "Deployed" };

// ---- seed people from the allow-list so assignee works before anyone logs in
const upsertUser = db.prepare(
  `INSERT INTO users (email, name, last_seen) VALUES (?, ?, ?)
   ON CONFLICT(email) DO UPDATE SET last_seen = excluded.last_seen`
);
const seedUser = db.prepare(`INSERT OR IGNORE INTO users (email, name) VALUES (?, ?)`);
for (const e of auth.allowed) seedUser.run(e, nameFromEmail(e));

// ---- helpers
const rowToStory = (r) => ({
  id: r.id,
  key: `${KEY_PREFIX}-${r.id}`,
  title: r.title,
  description: r.description,
  status: r.status,
  priority: r.priority,
  type: r.type || "story",
  assignee: r.assignee,
  labels: JSON.parse(r.labels || "[]"),
  position: r.position,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  commentCount: r.comment_count ?? 0,
});

const LIST_SQL = `
  SELECT s.*, (SELECT COUNT(*) FROM comments c WHERE c.story_id = s.id) AS comment_count
  FROM stories s`;

const getStory = (id) => {
  const r = db.prepare(`${LIST_SQL} WHERE s.id = ?`).get(id);
  return r ? rowToStory(r) : null;
};

const log = (storyId, actor, type, detail = "") =>
  db
    .prepare(`INSERT INTO activity (story_id, actor, type, detail, created_at) VALUES (?,?,?,?,?)`)
    .run(storyId, actor, type, detail, now());

function cleanLabels(v) {
  if (!Array.isArray(v)) return [];
  const seen = new Set();
  for (const l of v) {
    const s = String(l).trim().toLowerCase().slice(0, 24);
    if (s) seen.add(s);
    if (seen.size >= 8) break;
  }
  return [...seen];
}

function validAssignee(email) {
  if (email == null || email === "") return null;
  const e = String(email).toLowerCase();
  return db.prepare(`SELECT 1 FROM users WHERE email = ?`).get(e) ? e : undefined;
}

const nextPosition = (status) => {
  const r = db.prepare(`SELECT MAX(position) AS m FROM stories WHERE status = ?`).get(status);
  return (r.m ?? 0) + 1024;
};

function positionBefore(status, beforeId, selfId) {
  if (!beforeId) return nextPosition(status);
  const before = db.prepare(`SELECT position FROM stories WHERE id = ? AND status = ?`).get(beforeId, status);
  if (!before) return nextPosition(status);
  const prev = db
    .prepare(`SELECT MAX(position) AS p FROM stories WHERE status = ? AND position < ? AND id != ?`)
    .get(status, before.position, selfId ?? -1);
  return prev.p == null ? before.position - 1024 : (prev.p + before.position) / 2;
}

// ---- auth gate
app.addHook("onRequest", async (req, reply) => {
  if (req.url === "/healthz") return;
  const who = await auth.identify(req);
  if (!who) return reply.code(401).send({ error: "Not signed in" });
  if (who.denied) return reply.code(403).send({ error: "You don't have access to this board" });
  req.user = who.email;
  if (req.url === "/api/me") upsertUser.run(who.email, nameFromEmail(who.email), now());
});

app.get("/healthz", async () => ({ ok: true }));

app.get("/api/me", async (req) => {
  const u = db.prepare(`SELECT email, name FROM users WHERE email = ?`).get(req.user);
  return { email: req.user, name: u?.name ?? nameFromEmail(req.user), keyPrefix: KEY_PREFIX };
});

app.get("/api/people", async () =>
  db.prepare(`SELECT email, name FROM users ORDER BY name`).all()
);

app.get("/api/stories", async () => {
  const rows = db.prepare(`${LIST_SQL} ORDER BY s.position`).all();
  return rows.map(rowToStory);
});

app.get("/api/stories/:id", async (req, reply) => {
  const story = getStory(Number(req.params.id));
  if (!story) return reply.code(404).send({ error: "Not found" });
  const comments = db
    .prepare(`SELECT id, author, body, created_at AS createdAt FROM comments WHERE story_id = ? ORDER BY id`)
    .all(story.id);
  const activity = db
    .prepare(`SELECT id, actor, type, detail, created_at AS createdAt FROM activity WHERE story_id = ? ORDER BY id DESC LIMIT 100`)
    .all(story.id);
  return { ...story, comments, activity };
});

app.post("/api/stories", async (req, reply) => {
  const b = req.body || {};
  const title = String(b.title || "").trim().slice(0, 200);
  if (!title) return reply.code(400).send({ error: "Title is required" });
  const status = STATUSES.includes(b.status) ? b.status : "created";
  const priority = PRIORITIES.includes(b.priority) ? b.priority : "medium";
  const type = TYPES.includes(b.type) ? b.type : "story";
  const assignee = validAssignee(b.assignee);
  if (assignee === undefined) return reply.code(400).send({ error: "Unknown assignee" });
  const t = now();
  const info = db
    .prepare(
      `INSERT INTO stories (title, description, status, priority, type, assignee, labels, position, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      title,
      String(b.description || "").slice(0, 20000),
      status,
      priority,
      type,
      assignee,
      JSON.stringify(cleanLabels(b.labels)),
      nextPosition(status),
      req.user,
      t,
      t
    );
  log(info.lastInsertRowid, req.user, "created", `in ${STATUS_LABEL[status]}`);
  return reply.code(201).send(getStory(info.lastInsertRowid));
});

app.patch("/api/stories/:id", async (req, reply) => {
  const id = Number(req.params.id);
  const cur = getStory(id);
  if (!cur) return reply.code(404).send({ error: "Not found" });
  const b = req.body || {};
  const sets = [];
  const vals = [];
  const changes = [];

  if (b.title !== undefined) {
    const title = String(b.title).trim().slice(0, 200);
    if (!title) return reply.code(400).send({ error: "Title is required" });
    if (title !== cur.title) { sets.push("title = ?"); vals.push(title); changes.push(["edited", "title"]); }
  }
  if (b.description !== undefined) {
    const d = String(b.description).slice(0, 20000);
    if (d !== cur.description) { sets.push("description = ?"); vals.push(d); changes.push(["edited", "description"]); }
  }
  if (b.priority !== undefined) {
    if (!PRIORITIES.includes(b.priority)) return reply.code(400).send({ error: "Bad priority" });
    if (b.priority !== cur.priority) {
      sets.push("priority = ?"); vals.push(b.priority);
      changes.push(["priority", `${cur.priority} → ${b.priority}`]);
    }
  }
  if (b.type !== undefined) {
    if (!TYPES.includes(b.type)) return reply.code(400).send({ error: "Bad type" });
    if (b.type !== cur.type) {
      sets.push("type = ?"); vals.push(b.type);
      changes.push(["type", `${cur.type} → ${b.type}`]);
    }
  }
  if (b.assignee !== undefined) {
    const a = validAssignee(b.assignee);
    if (a === undefined) return reply.code(400).send({ error: "Unknown assignee" });
    if (a !== cur.assignee) {
      sets.push("assignee = ?"); vals.push(a);
      changes.push(["assigned", a ? nameFromEmail(a) : "nobody"]);
    }
  }
  if (b.labels !== undefined) {
    const l = cleanLabels(b.labels);
    if (JSON.stringify(l) !== JSON.stringify(cur.labels)) {
      sets.push("labels = ?"); vals.push(JSON.stringify(l));
      changes.push(["edited", "labels"]);
    }
  }
  if (b.status !== undefined || b.beforeId !== undefined) {
    const status = b.status ?? cur.status;
    if (!STATUSES.includes(status)) return reply.code(400).send({ error: "Bad status" });
    const pos = positionBefore(status, b.beforeId ? Number(b.beforeId) : null, id);
    if (status !== cur.status) {
      changes.push(["moved", `${STATUS_LABEL[cur.status]} → ${STATUS_LABEL[status]}`]);
    }
    sets.push("status = ?", "position = ?");
    vals.push(status, pos);
  }

  if (sets.length) {
    sets.push("updated_at = ?");
    vals.push(now(), id);
    db.prepare(`UPDATE stories SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
    // collapse multiple field edits into one activity row
    const edited = changes.filter((c) => c[0] === "edited").map((c) => c[1]);
    if (edited.length) log(id, req.user, "edited", edited.join(", "));
    for (const [type, detail] of changes) if (type !== "edited") log(id, req.user, type, detail);
  }
  return getStory(id);
});

app.delete("/api/stories/:id", async (req, reply) => {
  const info = db.prepare(`DELETE FROM stories WHERE id = ?`).run(Number(req.params.id));
  if (!info.changes) return reply.code(404).send({ error: "Not found" });
  return { ok: true };
});

app.post("/api/stories/:id/comments", async (req, reply) => {
  const id = Number(req.params.id);
  if (!getStory(id)) return reply.code(404).send({ error: "Not found" });
  const body = String(req.body?.body || "").trim().slice(0, 5000);
  if (!body) return reply.code(400).send({ error: "Comment is empty" });
  const t = now();
  const info = db
    .prepare(`INSERT INTO comments (story_id, author, body, created_at) VALUES (?,?,?,?)`)
    .run(id, req.user, body, t);
  db.prepare(`UPDATE stories SET updated_at = ? WHERE id = ?`).run(t, id);
  log(id, req.user, "commented");
  return reply.code(201).send({ id: info.lastInsertRowid, author: req.user, body, createdAt: t });
});

app.register(fastifyStatic, {
  root: path.join(here, "..", "public"),
  maxAge: "5m",
});

const port = Number(env.PORT || 3000);
app.listen({ port, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
