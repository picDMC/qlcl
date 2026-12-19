const express = require('express');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const A = require('./auth');

const router = express.Router();
const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'bieu-mau-nghiem-thu.json'), 'utf8'));
const TPL = Object.fromEntries(CATALOG.templates.map((t) => [t.code, t]));

const PARTIES = ['quan_tri', 'cdt', 'tvqlda', 'tvtk', 'tvgs', 'nttc', 'tn', 'xem'];
const APPROVERS = ['quan_tri', 'cdt', 'tvqlda', 'tvgs'];
const STATUSES = ['nhap', 'cho_duyet', 'da_duyet', 'tu_choi'];
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'Lỗi máy chủ.' }); });
const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

// ---------- Xác thực ----------
router.post('/auth/login', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const pw = String(req.body.password || '');
  const key = req.ip + '|' + email;
  if (A.loginLimited(key)) return res.status(429).json({ error: 'Thử sai quá nhiều lần. Đợi 10 phút rồi thử lại.' });
  const u = await db.get('SELECT * FROM users WHERE email = ?', [email]);
  if (!u || !u.active || !A.check(pw, u.password_hash)) {
    A.loginFailed(key);
    return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng.' });
  }
  A.loginOk(key);
  A.setCookie(res, u);
  await A.audit(u.id, 'login');
  res.json({ user: A.publicUser(u) });
}));
router.post('/auth/logout', (req, res) => { A.clearCookie(res); res.json({ ok: true }); });

router.use(A.requireAuth);

router.get('/auth/me', (req, res) => res.json({ user: A.publicUser(req.user) }));
router.post('/auth/password', wrap(async (req, res) => {
  const { current, next } = req.body;
  if (!A.check(String(current || ''), req.user.password_hash)) return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'Mật khẩu mới cần ít nhất 8 ký tự.' });
  await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [A.hash(next), req.user.id]);
  await A.audit(req.user.id, 'password_change');
  res.json({ ok: true });
}));

router.get('/catalog', (req, res) => res.json(CATALOG));

// ---------- Người dùng (quản trị) ----------
router.get('/users', A.requireAdmin, wrap(async (req, res) => {
  const rows = await db.all('SELECT id,email,name,role,active FROM users ORDER BY name');
  res.json(rows.map(A.publicUser));
}));
router.post('/users', A.requireAdmin, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const name = String(req.body.name || '').trim();
  const pw = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'user';
  if (!/^\S+@\S+\.\S+$/.test(email) || !name) return res.status(400).json({ error: 'Cần email hợp lệ và họ tên.' });
  if (pw.length < 8) return res.status(400).json({ error: 'Mật khẩu cần ít nhất 8 ký tự.' });
  if (await db.get('SELECT id FROM users WHERE email = ?', [email])) return res.status(409).json({ error: 'Email đã tồn tại.' });
  const id = A.uid();
  await db.run('INSERT INTO users (id,email,name,password_hash,role,active,created_at) VALUES (?,?,?,?,?,1,?)',
    [id, email, name, A.hash(pw), role, A.now()]);
  await A.audit(req.user.id, 'user_create', id);
  res.json(A.publicUser(await db.get('SELECT * FROM users WHERE id = ?', [id])));
}));
router.patch('/users/:id', A.requireAdmin, wrap(async (req, res) => {
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  const name = req.body.name !== undefined ? String(req.body.name).trim() || u.name : u.name;
  const role = req.body.role ? (req.body.role === 'admin' ? 'admin' : 'user') : u.role;
  const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : u.active;
  if (u.id === req.user.id && (!active || role !== 'admin')) return res.status(400).json({ error: 'Không thể tự khóa hoặc hạ quyền chính mình.' });
  let h = u.password_hash;
  if (req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Mật khẩu cần ít nhất 8 ký tự.' });
    h = A.hash(String(req.body.password));
  }
  await db.run('UPDATE users SET name=?, role=?, active=?, password_hash=? WHERE id=?', [name, role, active, h, u.id]);
  await A.audit(req.user.id, 'user_update', u.id);
  res.json(A.publicUser(await db.get('SELECT * FROM users WHERE id = ?', [u.id])));
}));

// ---------- Dự án ----------
async function partyOf(user, projectId) {
  const p = await db.get('SELECT id FROM projects WHERE id = ? AND deleted = 0', [projectId]);
  if (!p) return { exists: false };
  if (user.role === 'admin') return { exists: true, party: 'quan_tri' };
  const m = await db.get('SELECT party FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, user.id]);
  return { exists: true, party: m ? m.party : null };
}
async function guard(req, res, projectId, need) {
  const { exists, party } = await partyOf(req.user, projectId);
  if (!exists) { res.status(404).json({ error: 'Không tìm thấy dự án.' }); return null; }
  if (!party) { res.status(403).json({ error: 'Bạn chưa được thêm vào dự án này.' }); return null; }
  if (need === 'edit' && party === 'xem') { res.status(403).json({ error: 'Vai trò Chỉ xem không được sửa.' }); return null; }
  if (need === 'owner' && party !== 'quan_tri') { res.status(403).json({ error: 'Chỉ quản trị dự án được làm việc này.' }); return null; }
  return party;
}
const projectOut = (p, party) => ({ id: p.id, name: p.name, data: parse(p.data), updated_at: p.updated_at, party });

router.get('/projects', wrap(async (req, res) => {
  const rows = req.user.role === 'admin'
    ? await db.all("SELECT p.*, 'quan_tri' AS party FROM projects p WHERE p.deleted = 0 ORDER BY p.updated_at DESC")
    : await db.all('SELECT p.*, m.party AS party FROM projects p JOIN project_members m ON m.project_id = p.id WHERE p.deleted = 0 AND m.user_id = ? ORDER BY p.updated_at DESC', [req.user.id]);
  res.json(rows.map((p) => projectOut(p, p.party)));
}));
router.post('/projects', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nhập tên dự án.' });
  const id = A.uid(), t = A.now();
  await db.run('INSERT INTO projects (id,name,data,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    [id, name, JSON.stringify(req.body.data || {}), req.user.id, t, t]);
  await db.run('INSERT INTO project_members (project_id,user_id,party) VALUES (?,?,?)', [id, req.user.id, 'quan_tri']);
  await A.audit(req.user.id, 'project_create', id);
  res.json(projectOut(await db.get('SELECT * FROM projects WHERE id = ?', [id]), 'quan_tri'));
}));
router.get('/projects/:id', wrap(async (req, res) => {
  const party = await guard(req, res, req.params.id); if (!party) return;
  res.json(projectOut(await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]), party));
}));
router.put('/projects/:id', wrap(async (req, res) => {
  const party = await guard(req, res, req.params.id, 'owner'); if (!party) return;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nhập tên dự án.' });
  await db.run('UPDATE projects SET name=?, data=?, updated_at=? WHERE id=?', [name, JSON.stringify(req.body.data || {}), A.now(), req.params.id]);
  await A.audit(req.user.id, 'project_update', req.params.id);
  res.json(projectOut(await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]), party));
}));
router.delete('/projects/:id', wrap(async (req, res) => {
  const party = await guard(req, res, req.params.id, 'owner'); if (!party) return;
  await db.run('UPDATE projects SET deleted = 1, updated_at = ? WHERE id = ?', [A.now(), req.params.id]);
  await A.audit(req.user.id, 'project_delete', req.params.id);
  res.json({ ok: true });
}));

router.get('/projects/:id/members', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id))) return;
  res.json(await db.all('SELECT u.id, u.name, u.email, m.party FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY u.name', [req.params.id]));
}));
router.post('/projects/:id/members', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id, 'owner'))) return;
  const u = await db.get('SELECT id FROM users WHERE email = ? AND active = 1', [String(req.body.email || '').trim().toLowerCase()]);
  if (!u) return res.status(404).json({ error: 'Không có tài khoản với email này. Nhờ quản trị hệ thống tạo tài khoản trước.' });
  const party = String(req.body.party || 'nttc');
  if (!PARTIES.includes(party)) return res.status(400).json({ error: 'Vai trò không hợp lệ.' });
  const cur = await db.get('SELECT party FROM project_members WHERE project_id = ? AND user_id = ?', [req.params.id, u.id]);
  if (cur) await db.run('UPDATE project_members SET party = ? WHERE project_id = ? AND user_id = ?', [party, req.params.id, u.id]);
  else await db.run('INSERT INTO project_members (project_id,user_id,party) VALUES (?,?,?)', [req.params.id, u.id, party]);
  res.json({ ok: true });
}));
router.put('/projects/:id/members/:userId', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id, 'owner'))) return;
  const party = String(req.body.party || '');
  if (!PARTIES.includes(party)) return res.status(400).json({ error: 'Vai trò không hợp lệ.' });
  if (!(await db.get('SELECT id FROM users WHERE id = ?', [req.params.userId]))) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  const cur = await db.get('SELECT party FROM project_members WHERE project_id = ? AND user_id = ?', [req.params.id, req.params.userId]);
  if (cur) await db.run('UPDATE project_members SET party = ? WHERE project_id = ? AND user_id = ?', [party, req.params.id, req.params.userId]);
  else await db.run('INSERT INTO project_members (project_id,user_id,party) VALUES (?,?,?)', [req.params.id, req.params.userId, party]);
  res.json({ ok: true });
}));
router.delete('/projects/:id/members/:userId', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id, 'owner'))) return;
  const owners = await db.all("SELECT user_id FROM project_members WHERE project_id = ? AND party = 'quan_tri'", [req.params.id]);
  if (owners.length === 1 && owners[0].user_id === req.params.userId) return res.status(400).json({ error: 'Dự án cần ít nhất một quản trị dự án.' });
  await db.run('DELETE FROM project_members WHERE project_id = ? AND user_id = ?', [req.params.id, req.params.userId]);
  res.json({ ok: true });
}));

// ---------- Biên bản ----------
const docOut = (d, full) => {
  const data = parse(d.data);
  const f = data.f || {};
  const o = { id: d.id, project_id: d.project_id, template_code: d.template_code, number: d.number, status: d.status,
    version: d.version, updated_at: d.updated_at, created_at: d.created_at, updated_by_name: d.updated_by_name || null,
    label: f.doi_tuong_coc_so ? 'Cọc ' + f.doi_tuong_coc_so : f.so_hieu_coc ? 'Cọc ' + f.so_hieu_coc : f.cong_viec_nghiem_thu || f.doi_tuong_nghiem_thu || f.ten_cong_viec || f.ten_vat_lieu || f.doi_tuong_lay_mau || '' };
  if (full) o.data = data;
  return o;
};
const DOC_SELECT = 'SELECT d.*, u.name AS updated_by_name FROM documents d LEFT JOIN users u ON u.id = d.updated_by';

router.get('/projects/:id/documents', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id))) return;
  const rows = await db.all(DOC_SELECT + ' WHERE d.project_id = ? AND d.deleted = 0 ORDER BY d.created_at', [req.params.id]);
  res.json(rows.map((d) => docOut(d, false)));
}));

// Dữ liệu cho in hàng loạt: lọc theo biểu mẫu, trạng thái, khoảng ngày cập nhật
router.get('/projects/:id/print', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id))) return;
  const codes = req.query.templates ? String(req.query.templates).split(',') : null;
  const sts = req.query.status ? String(req.query.status).split(',') : null;
  let rows = await db.all(DOC_SELECT + ' WHERE d.project_id = ? AND d.deleted = 0', [req.params.id]);
  if (codes) rows = rows.filter((d) => codes.includes(d.template_code));
  if (sts) rows = rows.filter((d) => sts.includes(d.status));
  if (req.query.from) rows = rows.filter((d) => d.updated_at >= String(req.query.from));
  if (req.query.to) rows = rows.filter((d) => d.updated_at <= String(req.query.to) + 'T23:59:59.999Z');
  const order = CATALOG.templates.map((t) => t.code);
  const nat = (a, b) => String(a).localeCompare(String(b), 'vi', { numeric: true });
  rows.sort((a, b) => order.indexOf(a.template_code) - order.indexOf(b.template_code) || nat(a.number, b.number) || nat(a.created_at, b.created_at));
  res.json(rows.map((d) => docOut(d, true)));
}));

router.get('/projects/:id/export', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id))) return;
  const p = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  const rows = await db.all(DOC_SELECT + ' WHERE d.project_id = ? AND d.deleted = 0 ORDER BY d.created_at', [req.params.id]);
  const out = { exported_at: A.now(), project: { id: p.id, name: p.name, data: parse(p.data) }, documents: rows.map((d) => docOut(d, true)) };
  res.setHeader('Content-Disposition', `attachment; filename="sao-luu-${p.id.slice(0, 8)}-${A.now().slice(0, 10)}.json"`);
  res.json(out);
}));

router.post('/projects/:id/documents', wrap(async (req, res) => {
  if (!(await guard(req, res, req.params.id, 'edit'))) return;
  const tpl = TPL[req.body.template_code];
  if (!tpl || tpl.kind === 'chi_muc_danh_muc') return res.status(400).json({ error: 'Biểu mẫu không hợp lệ hoặc chưa có thân biểu.' });
  const id = A.uid(), t = A.now();
  await db.run('INSERT INTO documents (id,project_id,template_code,number,status,data,version,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [id, req.params.id, tpl.code, String(req.body.number || '').slice(0, 80), 'nhap', JSON.stringify(req.body.data || {}), 1, req.user.id, req.user.id, t, t]);
  await A.audit(req.user.id, 'doc_create', id, { template: tpl.code });
  res.json(docOut(await db.get(DOC_SELECT + ' WHERE d.id = ?', [id]), true));
}));

async function loadDoc(req, res, need) {
  const d = await db.get(DOC_SELECT + ' WHERE d.id = ? AND d.deleted = 0', [req.params.id]);
  if (!d) { res.status(404).json({ error: 'Không tìm thấy biên bản.' }); return null; }
  const party = await guard(req, res, d.project_id, need);
  if (!party) return null;
  return { d, party };
}

router.get('/documents/:id', wrap(async (req, res) => {
  const r = await loadDoc(req, res); if (!r) return;
  res.json({ ...docOut(r.d, true), party: r.party });
}));

// Lưu tự động: kiểm tra phiên bản để không ghi đè nhầm bản của người khác
router.put('/documents/:id', wrap(async (req, res) => {
  const r = await loadDoc(req, res, 'edit'); if (!r) return;
  if (r.d.status === 'da_duyet') return res.status(423).json({ error: 'Biên bản đã duyệt và bị khóa. Nhờ người duyệt mở lại để sửa.' });
  if (r.d.status === 'cho_duyet') return res.status(423).json({ error: 'Biên bản đang chờ duyệt. Chuyển về nháp để sửa.' });
  const ver = Number(req.body.version);
  const data = req.body.data;
  if (!data || typeof data !== 'object') return res.status(400).json({ error: 'Thiếu dữ liệu biên bản.' });
  const t = A.now();
  const u = await db.run('UPDATE documents SET number=?, data=?, version=version+1, updated_by=?, updated_at=? WHERE id=? AND version=?',
    [String(req.body.number || '').slice(0, 80), JSON.stringify(data), req.user.id, t, r.d.id, ver]);
  if (!u.changes) {
    const cur = await db.get(DOC_SELECT + ' WHERE d.id = ?', [r.d.id]);
    return res.status(409).json({ error: 'Biên bản vừa được người khác sửa. Tải lại để xem bản mới nhất.', current: docOut(cur, true) });
  }
  res.json({ version: ver + 1, updated_at: t });
}));

// Chuyển trạng thái: nhap -> cho_duyet -> da_duyet | tu_choi ; da_duyet -> nhap (người duyệt mở lại)
router.post('/documents/:id/status', wrap(async (req, res) => {
  const r = await loadDoc(req, res, 'edit'); if (!r) return;
  const to = String(req.body.status || '');
  const from = r.d.status;
  if (!STATUSES.includes(to)) return res.status(400).json({ error: 'Trạng thái không hợp lệ.' });
  const canApprove = APPROVERS.includes(r.party);
  const ok =
    (['nhap', 'tu_choi'].includes(from) && to === 'cho_duyet') ||
    (from === 'cho_duyet' && to === 'nhap') ||
    (from === 'cho_duyet' && ['da_duyet', 'tu_choi'].includes(to) && canApprove) ||
    (from === 'da_duyet' && to === 'nhap' && canApprove);
  if (!ok) return res.status(403).json({ error: 'Bạn không được chuyển từ trạng thái này sang trạng thái đó.' });

  if (to === 'da_duyet') {
    // Quy tắc tuần tự: công đoạn cọc sau chỉ duyệt khi công đoạn liền trước của cùng cọc đã duyệt
    const tpl = TPL[r.d.template_code];
    const pile = (parse(r.d.data).f || {}).doi_tuong_coc_so;
    for (const prev of (tpl && tpl.requires_prev) || []) {
      const rows = await db.all('SELECT data, status FROM documents WHERE project_id = ? AND template_code = ? AND deleted = 0', [r.d.project_id, prev]);
      const hit = rows.some((x) => x.status === 'da_duyet' && String((parse(x.data).f || {}).doi_tuong_coc_so || '').trim() === String(pile || '').trim());
      if (!hit) return res.status(422).json({ error: `Chưa có biên bản ${TPL[prev].name} đã duyệt cho cọc "${pile || '?'}". Duyệt công đoạn trước rồi quay lại.` });
    }
  }
  await db.run('UPDATE documents SET status=?, version=version+1, updated_by=?, updated_at=? WHERE id=?', [to, req.user.id, A.now(), r.d.id]);
  await A.audit(req.user.id, 'doc_status', r.d.id, { from, to, comment: req.body.comment || '' });
  res.json(docOut(await db.get(DOC_SELECT + ' WHERE d.id = ?', [r.d.id]), true));
}));

router.delete('/documents/:id', wrap(async (req, res) => {
  const r = await loadDoc(req, res, 'edit'); if (!r) return;
  if (r.d.status === 'da_duyet') return res.status(423).json({ error: 'Biên bản đã duyệt, không xóa được.' });
  await db.run('UPDATE documents SET deleted = 1, updated_at = ? WHERE id = ?', [A.now(), r.d.id]);
  await A.audit(req.user.id, 'doc_delete', r.d.id);
  res.json({ ok: true });
}));

module.exports = router;
