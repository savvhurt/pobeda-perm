require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const nodemailer = require('nodemailer');

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Статические файлы
app.use(express.static('public'));
app.use('/images', express.static('images'));
app.use('/pdfs', express.static('pdfs'));
app.use('/documents/dokumenty', express.static('public/html/all-documents/documents'));
app.use('/documents/tarify', express.static('public/html/all-documents/tariffs'));
app.use('/documents/regionalnyy-operator', express.static('public/html/all-documents/regional-operator'));
app.use('/documents/kapitalnyy-remont', express.static('public/html/all-documents/major-overhaul'));
app.use('/documents', express.static('public/html/all-documents'));
app.use(express.static('public/html'));

// Подключение к базе данных
const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: Number(process.env.DB_PORT || 3306)
});

// настройка почты для восстановления пароля
let mailer = null;
if (process.env.SMTP_HOST) {
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

// случайная строка из букв и цифр (пароль, гостевая заявка)
function randomString(length) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function isPhone(value) {
  return /^[+()\d\s-]{5,40}$/.test(value);
}

function isTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function normalizeDate(value) {
  const v = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const parts = v.split('-');
    return parts[2] + '.' + parts[1] + '.' + parts[0];
  }
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(v)) return v;
  return '';
}

function userInfo(row) {
  if (!row) return null;
  return {
    id: row.id,
    login: row.login,
    email: row.email,
    full_name: row.full_name,
    phone: row.phone,
    address: row.address,
    premises: row.premises,
    account_number: row.account_number,
    role: row.role,
    created_at: row.created_at
  };
}

async function currentUser(req) {
  if (!req.session || !req.session.userId) return null;
  const result = await db.query('SELECT * FROM users WHERE id = ? AND is_active = 1 LIMIT 1', [req.session.userId]);
  const rows = result[0];
  return rows[0] || null;
}

async function getUser(id) {
  const result = await db.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  const rows = result[0];
  return rows[0] || null;
}

// сохраняю обращение в базу
async function saveFeedback(req, name, email, message) {
  const user = await currentUser(req);
  const ip = String(req.ip || '').slice(0, 64);
  await db.query(
    'INSERT INTO feedback (user_id, name, email, message, ip, url, consent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [user ? user.id : null, name, email, message, ip, '/contacts/', 1]
  );
}

// привязываю гостевые заявки к аккаунту после входа
async function attachGuestRequests(userId, token) {
  const guestToken = String(token || '').trim();
  if (!/^[a-zA-Z0-9]{16,64}$/.test(guestToken)) return;
  await db.query('UPDATE requests SET user_id = ? WHERE guest_token = ? AND user_id IS NULL', [
    userId,
    guestToken
  ]);
}

async function requireAuth(req, res, next) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'Требуется авторизация' });
  req.user = user;
  next();
}

async function requireAdmin(req, res, next) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'Требуется авторизация' });
  if (user.role !== 'admin') return res.status(403).json({ ok: false, error: 'Недостаточно прав' });
  req.user = user;
  next();
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use(session({
  secret: process.env.SESSION_SECRET || 'pobeda_secret',
  resave: false,
  saveUninitialized: false
}));

// регистрирую нового пользователя
app.post('/api/auth/register', async (req, res) => {
  const login = String(req.body.login || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';
  const fullName = String(req.body.full_name || '').trim();
  const phone = String(req.body.phone || '').trim();
  const address = String(req.body.address || '').trim();
  const premises = String(req.body.premises || '').trim();
  const accountNumber = String(req.body.account_number || '').trim();

  if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(login)) {
    return res.status(400).json({ ok: false, error: 'Логин: 3–64 символа, латиница, цифры, . _ -' });
  }
  if (!isEmail(email)) return res.status(400).json({ ok: false, error: 'Укажите корректный e-mail' });
  if (password.length < 6 || password.length > 72) {
    return res.status(400).json({ ok: false, error: 'Пароль должен содержать от 6 до 72 символов' });
  }
  if (phone && !isPhone(phone)) return res.status(400).json({ ok: false, error: 'Некорректный телефон' });
  if (!(req.body.consent === true || req.body.consent === 'on')) {
    return res.status(400).json({ ok: false, error: 'Необходимо согласие на обработку персональных данных' });
  }

  const dupResult = await db.query('SELECT id FROM users WHERE login = ? OR email = ? LIMIT 1', [login, email]);
  if (dupResult[0].length) {
    return res.status(409).json({ ok: false, error: 'Пользователь с таким логином или e-mail уже существует' });
  }

  const hash = await bcrypt.hash(password, 10);
  const insertResult = await db.query(
    `INSERT INTO users (login, email, password_hash, full_name, phone, address, premises, account_number, role)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user')`,
    [login, email, hash, fullName, phone, address, premises, accountNumber]
  );
  const userId = insertResult[0].insertId;

  req.session.userId = userId;
  await attachGuestRequests(userId, req.body.guest_token);

  const user = await getUser(userId);
  return res.status(201).json({ ok: true, user: userInfo(user) });
});

// вхожу в личный кабинет
app.post('/api/auth/login', async (req, res) => {
  const login = String(req.body.login || '').trim();
  const password = req.body.password || '';
  if (!login || !password) {
    return res.status(400).json({ ok: false, error: 'Введите логин и пароль' });
  }

  const result = await db.query('SELECT * FROM users WHERE login = ? OR email = ? LIMIT 1', [login, login.toLowerCase()]);
  const user = result[0][0];
  if (!user) return res.status(401).json({ ok: false, error: 'Неверный логин или пароль' });
  if (!user.is_active) return res.status(403).json({ ok: false, error: 'Учётная запись отключена' });

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) return res.status(401).json({ ok: false, error: 'Неверный логин или пароль' });

  req.session.userId = user.id;
  if (req.body.remember === true || req.body.remember === 'on') {
    req.session.cookie.maxAge = 30 * 24 * 60 * 60 * 1000;
  }
  await attachGuestRequests(user.id, req.body.guest_token);

  return res.json({ ok: true, user: userInfo(user) });
});

// выхожу из личного кабинета
app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(function () {
    res.json({ ok: true });
  });
});

// проверяю, кто сейчас вошёл
app.get('/api/auth/me', async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.json({ authenticated: false, user: null });
  return res.json({ authenticated: true, user: userInfo(user) });
});

// восстанавливаю пароль и отправляю новый на email
app.post('/api/auth/forgot', async (req, res) => {
  const login = String(req.body.login || '').trim();
  if (!login) return res.status(400).json({ ok: false, error: 'Укажите логин или e-mail' });

  const result = await db.query(
    'SELECT id, email FROM users WHERE login = ? OR email = ? LIMIT 1',
    [login, login.toLowerCase()]
  );
  const user = result[0][0];
  if (!user) {
    return res.json({ ok: true, message: 'Если такая учётная запись существует, письмо будет отправлено.' });
  }

  const newPassword = randomString(10);
  const hash = await bcrypt.hash(newPassword, 10);
  await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, user.id]);

  // если SMTP не настроен, показываю пароль прямо в окне (демо-режим)
  if (!mailer) {
    console.log('Демо-режим. Новый пароль для ' + user.email + ': ' + newPassword);
    return res.json({
      ok: true,
      message: 'Почта не настроена, поэтому пароль показан здесь.',
      demo_password: newPassword
    });
  }

  try {
    await mailer.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: user.email,
      subject: 'Восстановление пароля — УК «Победа»',
      text: 'Здравствуйте! Новый пароль для входа: ' + newPassword
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({ ok: false, error: 'Не удалось отправить письмо' });
  }

  return res.json({ ok: true, message: 'Новый пароль отправлен на ' + user.email });
});

// получаю данные личного кабинета
app.get('/api/account', requireAuth, async (req, res) => {
  const user = req.user;

  const debtResult = await db.query(
    'SELECT COALESCE(SUM(total), 0) AS debt, COUNT(*) AS unpaid_count FROM receipts WHERE user_id = ? AND paid = 0',
    [user.id]
  );
  const debt = debtResult[0][0];

  const paymentsResult = await db.query(
    'SELECT COALESCE(SUM(amount), 0) AS paid_total, MAX(created_at) AS last_payment FROM payments WHERE user_id = ?',
    [user.id]
  );
  const payments = paymentsResult[0][0];

  const requestsResult = await db.query('SELECT COUNT(*) AS total FROM requests WHERE user_id = ?', [user.id]);
  const requests = requestsResult[0][0];

  return res.json({
    ok: true,
    user: userInfo(user),
    stats: {
      debt: Number(debt.debt || 0),
      unpaid_count: Number(debt.unpaid_count || 0),
      paid_total: Number(payments.paid_total || 0),
      last_payment: payments.last_payment || null,
      requests_total: Number(requests.total || 0)
    }
  });
});

// сохраняю изменения профиля
app.put('/api/account', requireAuth, async (req, res) => {
  const user = req.user;

  const fullName = String(req.body.full_name || '').trim();
  const phone = String(req.body.phone || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const address = String(req.body.address || '').trim();
  const premises = String(req.body.premises || '').trim();
  const accountNumber = String(req.body.account_number || '').trim();

  if (email && !isEmail(email)) return res.status(400).json({ ok: false, error: 'Некорректный e-mail' });
  if (phone && !isPhone(phone)) return res.status(400).json({ ok: false, error: 'Некорректный телефон' });

  if (email && email !== user.email) {
    const dupResult = await db.query('SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1', [email, user.id]);
    if (dupResult[0].length) {
      return res.status(409).json({ ok: false, error: 'Этот e-mail уже используется' });
    }
  }

  await db.query(
    'UPDATE users SET full_name = ?, phone = ?, email = ?, address = ?, premises = ?, account_number = ? WHERE id = ?',
    [
      fullName || user.full_name,
      phone || user.phone,
      email || user.email,
      address || user.address,
      premises || user.premises,
      accountNumber || user.account_number,
      user.id
    ]
  );

  const updated = await getUser(user.id);
  return res.json({ ok: true, user: userInfo(updated) });
});

function receiptInfo(row) {
  let items = [];
  try {
    items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
  } catch (e) {
    items = [];
  }
  return {
    id: row.id,
    period: row.period,
    account_number: row.account_number,
    items: Array.isArray(items) ? items : [],
    total: Number(row.total || 0),
    paid: !!row.paid,
    created_at: row.created_at
  };
}

// получаю квитанции пользователя
app.get('/api/receipts', requireAuth, async (req, res) => {
  const result = await db.query(
    "SELECT * FROM receipts WHERE user_id = ? ORDER BY STR_TO_DATE(period, '%m.%Y') DESC, id DESC",
    [req.session.userId]
  );
  const rows = result[0];
  const receipts = [];
  let accrued = 0;
  let paid = 0;

  for (let i = 0; i < rows.length; i++) {
    const receipt = receiptInfo(rows[i]);
    receipts.push(receipt);
    accrued += receipt.total;
    if (receipt.paid) paid += receipt.total;
  }

  return res.json({
    ok: true,
    receipts,
    summary: {
      accrued: Number(accrued.toFixed(2)),
      paid: Number(paid.toFixed(2)),
      debt: Number((accrued - paid).toFixed(2))
    }
  });
});

const METER_LABELS = {
  cold_water: 'Холодная вода',
  hot_water: 'Горячая вода',
  electricity: 'Электроэнергия',
  gas: 'Газ'
};

// получаю показания счётчиков
app.get('/api/meters', requireAuth, async (req, res) => {
  const result = await db.query('SELECT * FROM meters WHERE user_id = ? ORDER BY type ASC, id DESC', [
    req.session.userId
  ]);
  const rows = result[0];
  const meters = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    meters.push({
      id: row.id,
      type: row.type,
      type_label: METER_LABELS[row.type] || row.type,
      serial: row.serial,
      previous_value: Number(row.previous_value || 0),
      current_value: Number(row.current_value || 0),
      period: row.period,
      created_at: row.created_at
    });
  }

  return res.json({ ok: true, meters });
});

// сохраняю новые показания счётчика
app.post('/api/meters', requireAuth, async (req, res) => {
  const type = String(req.body.type || '').trim();
  if (!METER_LABELS[type]) {
    return res.status(400).json({ ok: false, error: 'Неизвестный тип счётчика' });
  }

  const currentValue = Number(req.body.current_value);
  if (req.body.current_value === '' || req.body.current_value == null ||
      !Number.isFinite(currentValue) || currentValue < 0) {
    return res.status(400).json({ ok: false, error: 'Укажите корректное показание' });
  }

  const now = new Date();
  const defaultPeriod = String(now.getMonth() + 1).padStart(2, '0') + '.' + now.getFullYear();
  const period = String(req.body.period || '').trim() || defaultPeriod;
  if (!/^\d{2}\.\d{4}$/.test(period)) {
    return res.status(400).json({ ok: false, error: 'Некорректный период' });
  }

  const latestResult = await db.query('SELECT * FROM meters WHERE user_id = ? AND type = ? ORDER BY id DESC LIMIT 1', [
    req.session.userId,
    type
  ]);
  const latestRows = latestResult[0];
  const previousValue = latestRows.length ? Number(latestRows[0].current_value) : 0;
  if (currentValue < previousValue) {
    return res.status(400).json({
      ok: false,
      error: 'Новое показание не может быть меньше предыдущего (' + previousValue + ')'
    });
  }

  const samePeriodResult = await db.query(
    'SELECT id FROM meters WHERE user_id = ? AND type = ? AND period = ? LIMIT 1',
    [req.session.userId, type, period]
  );
  const samePeriod = samePeriodResult[0];

  if (samePeriod.length) {
    await db.query('UPDATE meters SET current_value = ? WHERE id = ?', [currentValue, samePeriod[0].id]);
  } else {
    await db.query(
      'INSERT INTO meters (user_id, account_number, type, serial, previous_value, current_value, period) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        req.session.userId,
        req.user.account_number,
        type,
        latestRows.length ? latestRows[0].serial : String(req.body.serial || '').trim(),
        previousValue,
        currentValue,
        period
      ]
    );
  }

  return res.json({ ok: true, message: 'Показания сохранены' });
});

// получаю историю платежей
app.get('/api/payments', requireAuth, async (req, res) => {
  const result = await db.query('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 100', [
    req.session.userId
  ]);
  return res.json({ ok: true, payments: result[0] });
});

// провожу демонстрационный платёж
app.post('/api/payments', requireAuth, async (req, res) => {
  const allowed = ['MAIN', 'FINES_MAIN', 'OVERHAUL', 'FINES_OVERHAUL'];
  const receiptType = String(req.body.receipt_type || '').trim().toUpperCase();
  if (!allowed.includes(receiptType)) {
    return res.status(400).json({ ok: false, error: 'Некорректный тип квитанции' });
  }

  const unpaidResult = await db.query('SELECT id, total FROM receipts WHERE user_id = ? AND paid = 0', [
    req.session.userId
  ]);
  const unpaid = unpaidResult[0];
  if (!unpaid.length) {
    return res.status(400).json({ ok: false, error: 'Нет неоплаченных квитанций' });
  }

  let amount = 0;
  const ids = [];
  for (let i = 0; i < unpaid.length; i++) {
    amount += Number(unpaid[i].total);
    ids.push(unpaid[i].id);
  }

  const paymentResult = await db.query(
    "INSERT INTO payments (user_id, account_number, receipt_type, amount, status) VALUES (?, ?, ?, ?, 'completed')",
    [req.session.userId, req.user.account_number, receiptType, amount]
  );
  await db.query('UPDATE receipts SET paid = 1 WHERE user_id = ? AND id IN (?)', [req.session.userId, ids]);

  return res.json({
    ok: true,
    message: 'Платёж проведён',
    payment: { id: paymentResult[0].insertId, amount, receipt_type: receiptType, status: 'completed' },
    paid_receipts: ids.length
  });
});

// получаю настройки подписки
app.get('/api/subscriptions', requireAuth, async (req, res) => {
  const result = await db.query('SELECT channel, enabled FROM subscriptions WHERE user_id = ?', [
    req.session.userId
  ]);
  const rows = result[0];
  const subscriptions = { email: false, sms: false };

  for (let i = 0; i < rows.length; i++) {
    subscriptions[rows[i].channel] = !!rows[i].enabled;
  }

  return res.json({ ok: true, subscriptions });
});

// включаю или выключаю подписку
app.post('/api/subscriptions', requireAuth, async (req, res) => {
  const channel = String(req.body.channel || '').trim();
  if (channel !== 'email' && channel !== 'sms') {
    return res.status(400).json({ ok: false, error: 'Неизвестный канал подписки' });
  }
  const enabled = (req.body.enabled === true || req.body.enabled === 'on') ? 1 : 0;

  const existingResult = await db.query(
    'SELECT id FROM subscriptions WHERE user_id = ? AND channel = ? LIMIT 1',
    [req.session.userId, channel]
  );
  const existing = existingResult[0];

  if (existing.length) {
    await db.query('UPDATE subscriptions SET enabled = ? WHERE id = ?', [enabled, existing[0].id]);
  } else {
    await db.query('INSERT INTO subscriptions (user_id, channel, enabled) VALUES (?, ?, ?)', [
      req.session.userId,
      channel,
      enabled
    ]);
  }

  return res.json({ ok: true, enabled: !!enabled });
});

// создаю новую заявку
app.post('/api/requests', async (req, res) => {
  const user = await currentUser(req);

  const address = String(req.body.address || '').trim();
  const premises = String(req.body.premises || '').trim();
  const accountNumber = String(req.body.account_number || '').trim();
  const description = String(req.body.description || '').trim();
  const contactPerson = String(req.body.contact_person || '').trim();
  const phone = String(req.body.phone || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const desiredDate = normalizeDate(req.body.desired_date);
  const timeFrom = String(req.body.time_from || '').trim();
  const timeTo = String(req.body.time_to || '').trim();

  if (!address) return res.status(400).json({ ok: false, error: 'Укажите адрес' });
  if (!accountNumber) return res.status(400).json({ ok: false, error: 'Укажите лицевой счёт' });
  if (!description) return res.status(400).json({ ok: false, error: 'Опишите проблему' });
  if (phone && !isPhone(phone)) return res.status(400).json({ ok: false, error: 'Некорректный телефон' });
  if (email && !isEmail(email)) return res.status(400).json({ ok: false, error: 'Некорректный e-mail' });
  if ((timeFrom && !isTime(timeFrom)) || (timeTo && !isTime(timeTo))) {
    return res.status(400).json({ ok: false, error: 'Некорректное время' });
  }
  if (timeFrom && timeTo && timeTo <= timeFrom) {
    return res.status(400).json({ ok: false, error: 'Время «по» должно быть позже времени «с»' });
  }
  if (!(req.body.consent === true || req.body.consent === 'on')) {
    return res.status(400).json({ ok: false, error: 'Необходимо согласие на обработку персональных данных' });
  }

  let guestToken = null;
  if (!user) {
    const supplied = String(req.body.guest_token || '').trim();
    guestToken = /^[a-zA-Z0-9]{16,64}$/.test(supplied) ? supplied : randomString(32);
  }

  const insertResult = await db.query(
    `INSERT INTO requests
      (number, user_id, guest_token, address, premises, account_number, description,
       contact_person, phone, email, desired_date, time_from, time_to, status)
     VALUES ('PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
    [
      user ? user.id : null,
      guestToken,
      address,
      premises,
      accountNumber,
      description,
      contactPerson,
      phone,
      email,
      desiredDate,
      timeFrom,
      timeTo
    ]
  );
  const insertId = insertResult[0].insertId;
  const number = 'З-' + String(insertId).padStart(6, '0');
  await db.query('UPDATE requests SET number = ? WHERE id = ?', [number, insertId]);

  const requestResult = await db.query('SELECT * FROM requests WHERE id = ?', [insertId]);

  return res.status(201).json({
    ok: true,
    request: requestResult[0][0],
    guest_token: guestToken,
    message: 'Заявка принята'
  });
});

// получаю заявки пользователя
app.get('/api/requests', requireAuth, async (req, res) => {
  // заодно привязываю гостевую заявку с этого браузера, если она есть
  await attachGuestRequests(req.session.userId, req.query.token);
  const result = await db.query('SELECT * FROM requests WHERE user_id = ? ORDER BY id DESC LIMIT 100', [
    req.session.userId
  ]);
  return res.json({ ok: true, requests: result[0] });
});

// получаю заявки гостя по токену
app.get('/api/requests/guest', async (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!/^[a-zA-Z0-9]{16,64}$/.test(token)) {
    return res.status(400).json({ ok: false, error: 'Некорректный токен' });
  }
  const result = await db.query('SELECT * FROM requests WHERE guest_token = ? ORDER BY id DESC LIMIT 50', [token]);
  return res.json({ ok: true, requests: result[0] });
});

// получаю все заявки для админа
app.get('/api/admin/requests', requireAdmin, async (req, res) => {
  const status = String(req.query.status || '').trim();
  const params = [];
  let where = '';

  if (status === 'new' || status === 'in_progress' || status === 'done' || status === 'cancelled') {
    where = 'WHERE r.status = ?';
    params.push(status);
  }

  const sql = 'SELECT r.*, u.login AS user_login, u.full_name AS user_full_name ' +
    'FROM requests r LEFT JOIN users u ON u.id = r.user_id ' +
    where + ' ORDER BY r.id DESC LIMIT 200';
  const result = await db.query(sql, params);
  return res.json({ ok: true, requests: result[0] });
});

// меняю статус заявки
app.patch('/api/admin/requests/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body.status || '').trim();
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  if (status !== 'new' && status !== 'in_progress' && status !== 'done' && status !== 'cancelled') {
    return res.status(400).json({ ok: false, error: 'Некорректный статус' });
  }

  await db.query('UPDATE requests SET status = ? WHERE id = ?', [status, id]);
  const result = await db.query('SELECT * FROM requests WHERE id = ? LIMIT 1', [id]);
  const rows = result[0];
  if (!rows.length) return res.status(404).json({ ok: false, error: 'Заявка не найдена' });
  return res.json({ ok: true, request: rows[0] });
});

// получаю все обращения для админа
app.get('/api/admin/feedback', requireAdmin, async (req, res) => {
  const result = await db.query('SELECT * FROM feedback ORDER BY id DESC LIMIT 200');
  return res.json({ ok: true, feedback: result[0] });
});

// отправляю обратную связь
app.post('/api/feedback', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const message = String(req.body.message || '').trim();
  const consent = req.body.consent === true || req.body.consent === 'on';

  if (!name || !message || !isEmail(email) || !consent) {
    return res.status(400).json({
      ok: false,
      error: 'Заполните имя, корректный e-mail и сообщение, подтвердите согласие'
    });
  }

  await saveFeedback(req, name, email, message);
  return res.status(201).json({ ok: true, message: 'Сообщение отправлено' });
});

// обрабатываю форму обратной связи со страницы контактов
app.post('/contacts/', async (req, res) => {
  const name = String(req.body.user_name || req.body.name || '').trim();
  const email = String(req.body.user_email || req.body.email || '').trim().toLowerCase();
  const message = String(req.body.MESSAGE || req.body.message || '').trim();

  if (!name || !message || !isEmail(email)) {
    return res.redirect('/contacts/?sent=0#feedbackForm');
  }

  await saveFeedback(req, name, email, message);
  return res.redirect('/contacts/?sent=1#feedbackForm');
});

// перенаправляю со старых адресов
app.get(['/about', '/about/'], (req, res) => res.redirect('/'));
// перенаправляю на страницу входа
app.get(['/auth', '/auth/'], (req, res) => res.redirect('/personal/'));
// перенаправляю на страницу поиска
app.get(['/documents/search', '/documents/search/'], (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.redirect('/search/' + (q ? '?q=' + encodeURIComponent(q) : ''));
});

app.use((req, res) => {
  if (req.path.indexOf('/api/') === 0) {
    return res.status(404).json({ ok: false, error: 'Метод не найден' });
  }
  res.status(404).send('Страница не найдена');
});

app.use((err, req, res, next) => {
  console.log(err);
  if (req.path.indexOf('/api/') === 0) {
    return res.status(500).json({ ok: false, error: 'Ошибка сервера' });
  }
  res.status(500).send('Ошибка сервера');
});

app.listen(PORT, () => {
  console.log('Сервер запущен: http://localhost:' + PORT);
});
