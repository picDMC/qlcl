const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('./db');

let SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET === 'doi-chuoi-nay') {
  if (process.env.NODE_ENV === 'production') {
    console.error('Thiếu JWT_SECRET. Đặt một chuỗi ngẫu nhiên dài trong biến môi trường.');
    process.exit(1);
  }
  SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[cảnh báo] JWT_SECRET chưa đặt: dùng khóa tạm, đăng nhập sẽ mất khi khởi động lại.');
}

const COOKIE = 'hs_token';
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

function setCookie(res, user) {
  const token = jwt.sign({ uid: user.id }, SECRET, { expiresIn: '7d' });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 3600 * 1000,
  });
}
const clearCookie = (res) => res.clearCookie(COOKIE);

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active });

async function loadUser(req) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return null;
  try {
    const { uid: id } = jwt.verify(token, SECRET);
    const u = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    return u && u.active ? u : null;
  } catch { return null; }
}

async function requireAuth(req, res, next) {
  const u = await loadUser(req);
  if (!u) return res.status(401).json({ error: 'Chưa đăng nhập hoặc phiên đã hết hạn.' });
  req.user = u;
  next();
}
const requireAdmin = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Chỉ quản trị viên được làm việc này.' });

// Chặn gọi chéo trang: yêu cầu ghi phải cùng nguồn (Origin) với máy chủ.
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch {}
    const target = req.headers['x-forwarded-host'] || req.headers.host;
    if (host !== target) return res.status(403).json({ error: 'Nguồn yêu cầu không hợp lệ.' });
  }
  next();
}

// Giới hạn thử đăng nhập sai: 10 lần / 10 phút / (IP + email)
const tries = new Map();
function loginLimited(key) {
  const t = Date.now();
  const rec = (tries.get(key) || []).filter((x) => t - x < 600000);
  tries.set(key, rec);
  return rec.length >= 10;
}
const loginFailed = (key) => tries.set(key, [...(tries.get(key) || []), Date.now()]);
const loginOk = (key) => tries.delete(key);

const hash = (pw) => bcrypt.hashSync(pw, 10);
const check = (pw, h) => bcrypt.compareSync(pw, h);

async function audit(userId, action, ref, detail) {
  try {
    await db.run('INSERT INTO audit (id, at, user_id, action, ref, detail) VALUES (?,?,?,?,?,?)',
      [uid(), now(), userId || null, action, ref || null, detail ? JSON.stringify(detail) : null]);
  } catch (e) { console.error('audit', e.message); }
}

async function seedAdmin() {
  const row = await db.get('SELECT id FROM users LIMIT 1');
  if (row) return;
  const email = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  let pw = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!pw || pw === 'doi-mat-khau-ngay') { pw = crypto.randomBytes(9).toString('base64url'); generated = true; }
  await db.run('INSERT INTO users (id,email,name,password_hash,role,active,created_at) VALUES (?,?,?,?,?,1,?)',
    [uid(), email, process.env.ADMIN_NAME || 'Quản trị hệ thống', hash(pw), 'admin', now()]);
  console.log(`[khởi tạo] Tài khoản quản trị: ${email}` + (generated ? ` | mật khẩu tạm: ${pw} (hãy đổi ngay)` : ''));
}

module.exports = { uid, now, setCookie, clearCookie, publicUser, loadUser, requireAuth, requireAdmin, sameOrigin,
  loginLimited, loginFailed, loginOk, hash, check, audit, seedAdmin };
