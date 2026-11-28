const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const rootDir = __dirname;
const publicDir = path.join(rootDir, "public");
const config = JSON.parse(
  fs.readFileSync(path.join(rootDir, "config", "database.json"), "utf8")
);

const dbPath = path.resolve(rootDir, config.filename);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (admin_id) REFERENCES admins(id)
  );
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY,
    student_no TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    program TEXT NOT NULL,
    year_level INTEGER NOT NULL,
    status TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    units INTEGER NOT NULL
  );
`);

seedIfEmpty();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const route = `${req.method} ${url.pathname}`;

    if (route === "POST /api/login") return await handleLogin(req, res);
    if (route === "POST /api/logout") return handleLogout(req, res);
    if (route === "GET /api/session") return handleSession(req, res);
    if (route === "GET /api/overview") return handleOverview(req, res);
    if (route === "GET /") return sendFile(res, path.join(publicDir, "index.html"));
    if (route === "GET /dashboard") {
      return sendFile(res, path.join(publicDir, "dashboard.html"));
    }
    if (req.method === "GET") return serveStatic(res, url.pathname);

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    if (error.message === "invalid json") {
      return sendJson(res, 400, { error: "Send the login as JSON." });
    }
    console.error(error);
    sendJson(res, 500, { error: "The registrar service hit an unexpected error." });
  }
});

server.listen(config.port, config.host, () => {
  console.log(
    `Edu Admin Portal running at http://${config.host}:${config.port}`
  );
  console.log(`Database: ${dbPath}`);
});

function seedIfEmpty() {
  const existing = db.prepare("SELECT COUNT(*) AS count FROM admins").get();
  if (existing.count > 0) return;

  const seed = JSON.parse(
    fs.readFileSync(path.join(rootDir, "data", "seed.json"), "utf8")
  );
  const insertAdmin = db.prepare(
    "INSERT INTO admins (name, email, password_hash, role) VALUES (?, ?, ?, ?)"
  );
  const insertStudent = db.prepare(
    "INSERT INTO students (student_no, full_name, program, year_level, status) VALUES (?, ?, ?, ?, ?)"
  );
  const insertCourse = db.prepare(
    "INSERT INTO courses (code, title, units) VALUES (?, ?, ?)"
  );

  insertAdmin.run(
    seed.admin.name,
    seed.admin.email.toLowerCase(),
    hashPassword(seed.admin.password),
    seed.admin.role
  );
  for (const student of seed.students) {
    insertStudent.run(
      student.studentNo,
      student.fullName,
      student.program,
      student.yearLevel,
      student.status
    );
  }
  for (const course of seed.courses) {
    insertCourse.run(course.code, course.title, course.units);
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(":");
  if (!salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  if (!email || !password) {
    return sendJson(res, 400, { error: "Email and password are required." });
  }

  const admin = db
    .prepare("SELECT id, name, email, role, password_hash FROM admins WHERE email = ?")
    .get(email);

  if (!admin || !verifyPassword(password, admin.password_hash)) {
    return sendJson(res, 401, { error: "Those credentials are not recognized." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  const hours = Number(config.sessionHours) || 8;
  const expires = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  db.prepare("INSERT INTO sessions (token, admin_id, expires_at) VALUES (?, ?, ?)").run(
    token,
    admin.id,
    expires
  );

  res.setHeader(
    "Set-Cookie",
    `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${hours * 3600}`
  );
  sendJson(res, 200, {
    admin: { name: admin.name, email: admin.email, role: admin.role }
  });
}

function handleLogout(req, res) {
  const token = readCookie(req, "sid");
  if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
  sendJson(res, 200, { ok: true });
}

function handleSession(req, res) {
  const admin = currentAdmin(req);
  if (!admin) return sendJson(res, 401, { error: "Sign in required." });
  sendJson(res, 200, { admin });
}

function handleOverview(req, res) {
  const admin = currentAdmin(req);
  if (!admin) return sendJson(res, 401, { error: "Sign in required." });

  const students = db
    .prepare(
      "SELECT student_no AS studentNo, full_name AS fullName, program, year_level AS yearLevel, status FROM students ORDER BY full_name"
    )
    .all();
  const courses = db
    .prepare("SELECT code, title, units FROM courses ORDER BY code")
    .all();
  const active = students.filter((student) => student.status === "Enrolled").length;

  sendJson(res, 200, {
    admin,
    stats: {
      students: students.length,
      enrolled: active,
      courses: courses.length
    },
    students,
    courses
  });
}

function currentAdmin(req) {
  const token = readCookie(req, "sid");
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT a.name, a.email, a.role
         FROM sessions s
         JOIN admins a ON a.id = s.admin_id
         WHERE s.token = ? AND s.expires_at > ?`
      )
      .get(token, new Date().toISOString()) || null
  );
}

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store"
  });
  res.end(data);
}

function serveStatic(res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }
  const filePath = path.resolve(publicDir, `.${decoded}`);
  const relative = path.relative(publicDir, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  sendFile(res, filePath);
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (error, body) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml"
    };
    res.writeHead(200, {
      "Content-Type": types[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(body);
  });
}
