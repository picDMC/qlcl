// Kiểm tra nhanh API: đăng nhập, phân quyền, lưu tự động, xung đột phiên bản, duyệt tuần tự, in hàng loạt.
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const PORT = 3999, B = `http://localhost:${PORT}/api`;
process.env.SQLITE_PATH = path.join(require('os').tmpdir(), 'hs-test-' + Date.now() + '.db');
const env = { ...process.env, PORT, ADMIN_EMAIL: 'admin@test.vn', ADMIN_PASSWORD: 'matkhau1234', JWT_SECRET: 'test', NODE_ENV: 'test' };
const srv = spawn('node', ['server/index.js'], { env, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok  ' : 'FAIL  ') + m); if (!c) fails++; };
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(B + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  };
}
(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(`http://localhost:${PORT}/healthz`); break; } catch { await sleep(150); } }
  const admin = client(), gs = client(), tc = client(), anon = client();
  ok((await anon('GET', '/projects')).s === 401, 'chưa đăng nhập bị chặn');
  ok((await admin('POST', '/auth/login', { email: 'admin@test.vn', password: 'sai' })).s === 401, 'sai mật khẩu bị từ chối');
  ok((await admin('POST', '/auth/login', { email: 'admin@test.vn', password: 'matkhau1234' })).s === 200, 'quản trị đăng nhập');
  ok((await admin('POST', '/users', { email: 'gs@test.vn', name: 'Giám sát', password: 'matkhau1234' })).s === 200, 'tạo người dùng giám sát');
  ok((await admin('POST', '/users', { email: 'tc@test.vn', name: 'Thi công', password: 'matkhau1234' })).s === 200, 'tạo người dùng thi công');
  await gs('POST', '/auth/login', { email: 'gs@test.vn', password: 'matkhau1234' });
  await tc('POST', '/auth/login', { email: 'tc@test.vn', password: 'matkhau1234' });
  ok((await gs('GET', '/users')).s === 403, 'người thường không xem danh sách người dùng');
  const p = (await admin('POST', '/projects', { name: 'Dự án thử', data: { du_an: 'X' } })).j;
  ok(!!p.id, 'tạo dự án');
  ok((await gs('GET', '/projects/' + p.id)).s === 403, 'người ngoài dự án bị chặn');
  ok((await admin('POST', `/projects/${p.id}/members`, { email: 'gs@test.vn', party: 'tvgs' })).s === 200, 'thêm giám sát vào dự án');
  ok((await admin('POST', `/projects/${p.id}/members`, { email: 'tc@test.vn', party: 'nttc' })).s === 200, 'thêm nhà thầu vào dự án');
  const mk = async (code, pile) => (await tc('POST', `/projects/${p.id}/documents`, { template_code: code, number: '01', data: { f: { doi_tuong_coc_so: pile } } })).j;
  const d1 = await mk('NT-CKN-01', 'C01');
  ok(d1.id && d1.version === 1, 'nhà thầu tạo biên bản');
  const sv = await tc('PUT', '/documents/' + d1.id, { version: 1, number: '01/BBNT', data: { f: { doi_tuong_coc_so: 'C01', x: 1 } } });
  ok(sv.s === 200 && sv.j.version === 2, 'tự động lưu tăng phiên bản');
  const cf = await tc('PUT', '/documents/' + d1.id, { version: 1, number: '01', data: { f: {} } });
  ok(cf.s === 409 && cf.j.current.version === 2, 'xung đột phiên bản trả 409');
  ok((await tc('POST', `/documents/${d1.id}/status`, { status: 'cho_duyet' })).s === 200, 'gửi duyệt');
  ok((await tc('POST', `/documents/${d1.id}/status`, { status: 'da_duyet' })).s === 403, 'nhà thầu không tự duyệt');
  ok((await tc('PUT', '/documents/' + d1.id, { version: 3, number: 'x', data: {} })).s === 423, 'đang chờ duyệt thì khóa sửa');
  ok((await gs('POST', `/documents/${d1.id}/status`, { status: 'da_duyet' })).s === 200, 'giám sát duyệt');
  const d2 = await mk('NT-CKN-02', 'C01');
  await tc('POST', `/documents/${d2.id}/status`, { status: 'cho_duyet' });
  ok((await gs('POST', `/documents/${d2.id}/status`, { status: 'da_duyet' })).s === 200, 'công đoạn 2 duyệt được vì công đoạn 1 đã duyệt');
  const d3 = await mk('NT-CKN-04', 'C01'); // yêu cầu NT-CKN-03 đã duyệt
  await tc('POST', `/documents/${d3.id}/status`, { status: 'cho_duyet' });
  const r3 = await gs('POST', `/documents/${d3.id}/status`, { status: 'da_duyet' });
  ok(r3.s === 422, 'chặn duyệt khi thiếu công đoạn liền trước: ' + (r3.j && r3.j.error));
  const pr = await gs('GET', `/projects/${p.id}/print?templates=NT-CKN-01,NT-CKN-02&status=da_duyet`);
  ok(pr.s === 200 && pr.j.length === 2 && pr.j[0].data, 'in hàng loạt trả đủ dữ liệu, đúng thứ tự');
  ok((await tc('POST', `/projects/${p.id}/documents`, { template_code: 'TN-CKN-01' })).s === 400, 'biểu mẫu chưa có thân biểu bị từ chối');
  ok((await gs('PUT', `/projects/${p.id}`, { name: 'đổi', data: {} })).s === 403, 'giám sát không sửa được thông tin dự án');
  ok((await tc('GET', `/projects/${p.id}/export`)).s === 200, 'sao lưu JSON');
  ok((await tc('DELETE', '/documents/' + d1.id)).s === 423, 'không xóa biên bản đã duyệt');
  srv.kill(); console.log(fails ? `\n${fails} lỗi` : '\nTất cả đạt'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
