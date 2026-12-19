require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const path = require('path');
const db = require('./db');
const A = require('./auth');

(async () => {
  await db.init();
  await A.seedAdmin();
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  app.use(express.json({ limit: '3mb' }));
  app.use(cookieParser());
  app.get('/healthz', (req, res) => res.json({ ok: true, db: db.kind() }));
  app.use('/api', A.sameOrigin, require('./routes'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không có đường dẫn này.' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Hồ sơ chất lượng chạy tại cổng ${port} (CSDL: ${db.kind()})`));
})().catch((e) => { console.error(e); process.exit(1); });
