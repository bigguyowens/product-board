# Product Board

Created → In Progress → QA → Deployed. Drag cards between lanes, search, comment, assign.

- Node 22, Fastify, SQLite (better-sqlite3), vanilla JS front end.
- Login is Cloudflare Access (Google). The app verifies the Access JWT and checks `ALLOWED_EMAILS`.
- Data: one SQLite file at `DB_PATH` (`/data/board.db` in the container).

Local: `npm install && npm run dev` then open http://localhost:3000
