require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const nodemailer = require('nodemailer');
const {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_ORDER,
  DOCUMENT_CATEGORY_BY_SEGMENT,
  escapeHtml,
  stripHtml,
  truncateText,
  sqlDateString,
  formatDateRu,
  documentUrl,
  documentIndexKey,
  houseTitle,
  rebuildSiteIndex
} = require('./lib/site-index');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const LAYOUT_PATH = path.join(__dirname, 'views', 'layout.html');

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

// общие помощники для динамических страниц и админки

let layoutTemplate = null;

// читаю общий HTML-шаблон страницы
function getLayoutTemplate() {
  if (!layoutTemplate) layoutTemplate = fs.readFileSync(LAYOUT_PATH, 'utf8');
  return layoutTemplate;
}

// собираю полную HTML-страницу из общего шаблона
function renderLayout(title, description, content) {
  return getLayoutTemplate()
    .replace('{{TITLE}}', escapeHtml(title))
    .replace('{{DESCRIPTION}}', escapeHtml(description || ''))
    .replace('{{CONTENT}}', content);
}

// отдаю страницу 404 в общем шаблоне
function sendNotFoundPage(res, title) {
  const heading = title || 'Страница не найдена';
  const content = '<style type="text/css">#content #left, #content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 10px; }</style>' +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">' + escapeHtml(heading) + '</h2>' +
    '<p>Запрошенная страница не найдена или снята с публикации.</p>' +
    '<p><a class="btn btn-green" href="/">На главную</a></p>' +
    '</div></div>';
  return res.status(404).type('html').send(renderLayout(heading, heading, content));
}

// проверяю дату в формате YYYY-MM-DD
function isValidSqlDate(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// превращаю значение в флаг 0/1
function toFlag(value, fallback) {
  if (value === undefined) return fallback ? 1 : 0;
  return (value === true || value === 1 || value === '1' || value === 'true' || value === 'on') ? 1 : 0;
}

// проверяю, что ссылка ведёт на локальный или внешний адрес
function isAllowedUrl(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  return text.startsWith('/') || /^https?:\/\//i.test(text);
}

const TRANSLIT_MAP = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

// транслитерирую строку для URL-идентификатора дома
function transliterate(value) {
  return String(value || '').toLowerCase().split('').map(function (char) {
    return Object.prototype.hasOwnProperty.call(TRANSLIT_MAP, char) ? TRANSLIT_MAP[char] : char;
  }).join('');
}

// делаю URL-идентификатор дома из адреса
function makeHouseSlug(address) {
  const slug = transliterate(address)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return slug || 'house';
}

// пересобираю индекс сайта после изменения контента
async function refreshContentIndex() {
  try {
    await rebuildSiteIndex(db);
  } catch (error) {
    console.log('Не удалось пересобрать индекс сайта:', error.message);
  }
}

// собираю ссылки пагинации для списка
function buildPaginationHtml(basePath, current, totalPages) {
  if (totalPages <= 1) return '';
  let html = '<div><div class="page-navigation"><span>Страницы:</span>';
  if (current > 1) {
    html += '<a href="' + basePath + '?PAGEN_1=' + (current - 1) + '">&larr;</a>';
  }
  for (let i = 1; i <= totalPages; i += 1) {
    html += i === current
      ? '<span class="selected">' + i + '</span>'
      : '<a href="' + basePath + '?PAGEN_1=' + i + '">' + i + '</a>';
  }
  if (current < totalPages) {
    html += '<a href="' + basePath + '?PAGEN_1=' + (current + 1) + '">&rarr;</a>';
  }
  return html + '</div></div>';
}

// форматирую адрес дома с переносом после города
function formatHouseAddressHtml(address) {
  const value = String(address || '');
  const pos = value.indexOf(',');
  if (pos === -1) return escapeHtml(value);
  return escapeHtml(value.slice(0, pos + 1)) + '<br>\n\t\t ' + escapeHtml(value.slice(pos + 1).trim());
}

// собираю боковое меню отчётности с активной категорией
function renderDocumentSidebar(activeCategory) {
  let rows = '';
  DOCUMENT_CATEGORY_ORDER.forEach(function (key, index) {
    const info = DOCUMENT_CATEGORIES[key];
    const active = key === activeCategory;
    rows += '<tr' + (active ? ' class="active"' : '') + '>' +
      '<td class="n">' + (index + 1) + '</td>' +
      '<td><a href="' + info.indexKey + '"' + (active ? ' class="active"' : '') + '>' +
      escapeHtml(info.label) + '</a></td></tr>\n';
  });
  return '<div id="left"><div class="column-in"><h2><em>Отчётность</em></h2>\n' +
    '<table class="list">\n' + rows + '</table>\n' +
    '<p style="text-align: left; font-size: 11pt">' +
    '<a href="/documents/" class="btn btn-outline-green">Все документы</a></p>\n' +
    '</div></div>\n' +
    '<style type="text/css">#content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 33%; }</style>\n';
}

// возвращаю данные пользователя без пароля для админки
function adminUserInfo(row) {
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
    is_active: !!row.is_active,
    created_at: row.created_at
  };
}

// получаю новость по id для админки
async function getAdminNews(id) {
  const result = await db.query(
    "SELECT id, title, DATE_FORMAT(news_date, '%Y-%m-%d') AS news_date, excerpt, content, is_published, created_at, updated_at " +
    'FROM news WHERE id = ? LIMIT 1', [id]
  );
  const row = result[0][0];
  if (!row) return null;
  row.is_published = !!row.is_published;
  return row;
}

// получаю документ по id для админки
async function getAdminDocument(id) {
  const result = await db.query(
    "SELECT id, category, title, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, file_url, description, is_published, created_at, updated_at " +
    'FROM documents WHERE id = ? LIMIT 1', [id]
  );
  const row = result[0][0];
  if (!row) return null;
  row.is_published = !!row.is_published;
  row.url = documentUrl(row.category, row.id);
  return row;
}

// получаю дом по id вместе с документами для админки
async function getAdminHouse(id) {
  const result = await db.query(
    "SELECT id, slug, address, title, image_url, year_built, floors, total_area, cadastral_number, " +
    'sort_order, is_published, created_at, updated_at FROM houses WHERE id = ? LIMIT 1', [id]
  );
  const row = result[0][0];
  if (!row) return null;
  row.is_published = !!row.is_published;
  const docsResult = await db.query(
    'SELECT id, title, file_url, sort_order FROM house_documents WHERE house_id = ? ORDER BY sort_order ASC, id ASC',
    [id]
  );
  row.documents = docsResult[0];
  return row;
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use(session({
  secret: process.env.SESSION_SECRET || 'pobeda_secret',
  resave: false,
  saveUninitialized: false
}));

// публичные динамические страницы

const LIST_PER_PAGE = 20;

// показываю список новостей
async function renderNewsList(req, res) {
  const perPage = LIST_PER_PAGE;
  let requestedPage = parseInt(req.query.PAGEN_1 || '1', 10);
  if (!Number.isFinite(requestedPage) || requestedPage < 1) requestedPage = 1;

  const countResult = await db.query('SELECT COUNT(*) AS total FROM news WHERE is_published = 1');
  const total = Number(countResult[0][0].total || 0);
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(requestedPage, totalPages);
  const offset = (current - 1) * perPage;

  const result = await db.query(
    "SELECT id, title, DATE_FORMAT(news_date, '%Y-%m-%d') AS news_date, excerpt, content " +
    'FROM news WHERE is_published = 1 ' +
    'ORDER BY (news_date IS NULL), news_date DESC, id DESC LIMIT ' + perPage + ' OFFSET ' + offset
  );
  const rows = result[0];
  let itemsHtml = '';
  rows.forEach(function (row) {
    const date = formatDateRu(row.news_date);
    const excerptText = row.excerpt ? String(row.excerpt) : truncateText(stripHtml(row.content), 250);
    itemsHtml += '\n<div class="list-item" id="bx_3218110189_' + row.id + '">\t' +
      (date ? '<span class="date-time">' + escapeHtml(date) + '</span>\t' : '') +
      '<h3 class="list-item-title"><a href="/news/' + row.id + '.html">' + escapeHtml(row.title) + '</a></h3>' +
      (excerptText
        ? '\t<div class="list-item-text">' + escapeHtml(excerptText).replace(/\n/g, '<br>') + '</div>'
        : '') +
      '\n</div>';
  });

  const content =
    '<style type="text/css">#content #left, #content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 10px; }</style>' +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">Новости</h2>' +
    '<div class="list-items">' +
    (itemsHtml || '<p>Новостей пока нет.</p>') +
    '</div>' +
    buildPaginationHtml('/news/', current, totalPages) +
    '</div></div>';

  return res.type('html').send(renderLayout(
    'Новости',
    'Самая свежая информация о деятельности управляющей компании',
    content
  ));
}

// показываю полную новость
async function renderNewsDetail(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return sendNotFoundPage(res, 'Новость не найдена');

  const result = await db.query(
    "SELECT id, title, DATE_FORMAT(news_date, '%Y-%m-%d') AS news_date, excerpt, content " +
    'FROM news WHERE id = ? AND is_published = 1 LIMIT 1', [id]
  );
  const row = result[0][0];
  if (!row) return sendNotFoundPage(res, 'Новость не найдена');

  const date = formatDateRu(row.news_date);
  const content =
    '<style type="text/css">#content #left, #content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 10px; }</style>' +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">' + escapeHtml(row.title) + '</h2>' +
    '<div class="news-detail">' +
    (date ? '\n<div class="news-date-time">' + escapeHtml(date) + '</div>' : '') +
    (row.content || '') +
    '</div>' +
    '<p><a href="/news/">Все новости</a></p>' +
    '</div></div>';

  return res.type('html').send(renderLayout(
    row.title,
    truncateText(stripHtml(row.excerpt || row.content), 200),
    content
  ));
}

// показываю список документов с учётом категории
async function renderDocumentsList(req, res, category) {
  const perPage = LIST_PER_PAGE;
  let requestedPage = parseInt(req.query.PAGEN_1 || '1', 10);
  if (!Number.isFinite(requestedPage) || requestedPage < 1) requestedPage = 1;

  const basePath = category ? DOCUMENT_CATEGORIES[category].indexKey : '/documents/';
  const where = category ? 'WHERE is_published = 1 AND category = ?' : 'WHERE is_published = 1';
  const params = category ? [category] : [];

  const countResult = await db.query('SELECT COUNT(*) AS total FROM documents ' + where, params);
  const total = Number(countResult[0][0].total || 0);
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(requestedPage, totalPages);
  const offset = (current - 1) * perPage;

  const result = await db.query(
    "SELECT id, category, title, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, description " +
    'FROM documents ' + where + ' ORDER BY doc_date DESC, id DESC LIMIT ' + perPage + ' OFFSET ' + offset,
    params
  );
  const rows = result[0];
  let itemsHtml = '';
  rows.forEach(function (row) {
    const date = formatDateRu(row.doc_date);
    const docCategory = DOCUMENT_CATEGORIES[row.category] ? row.category : 'documents';
    itemsHtml += '\n<div class="list-item" id="bx_3218110189_' + row.id + '">\t' +
      (date ? '<span class="date-time">' + escapeHtml(date) + '</span>\t' : '') +
      '<h3 class="list-item-title"><a href="' + documentUrl(docCategory, row.id) + '">' +
      escapeHtml(row.title) + '</a></h3>' +
      (row.description
        ? '\t<div class="list-item-text">' + escapeHtml(row.description).replace(/\n/g, '<br>') + '</div>'
        : '') +
      '\n</div>';
  });

  const heading = category ? DOCUMENT_CATEGORIES[category].label : 'Документы';
  const content = renderDocumentSidebar(category || null) +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">' + escapeHtml(heading) + '</h2>' +
    '<div class="list-items">' +
    (itemsHtml || '<p>Документов пока нет.</p>') +
    '</div>' +
    buildPaginationHtml(basePath, current, totalPages) +
    '<div class="search-form"><form action="/documents/search/" method="get">' +
    '<label for="documents-search-q">Поиск по документам:</label> ' +
    '<input type="text" id="documents-search-q" name="q" value="" size="15" maxlength="100" class="input" /> ' +
    '<input name="s" type="submit" value="Поиск" class="btn btn-outline-green btn-sm" />' +
    '</form></div>' +
    '</div></div>';

  return res.type('html').send(renderLayout(
    heading + ' — Отчётность',
    'Здесь собрана вся отчётная документация организации.',
    content
  ));
}

// показываю страницу документа
async function renderDocumentDetail(req, res, category, rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) return sendNotFoundPage(res, 'Документ не найден');

  const result = await db.query(
    "SELECT id, category, title, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, file_url, description " +
    'FROM documents WHERE id = ? AND is_published = 1 LIMIT 1', [id]
  );
  const row = result[0][0];
  if (!row) return sendNotFoundPage(res, 'Документ не найден');
  const docCategory = DOCUMENT_CATEGORIES[row.category] ? row.category : 'documents';
  if (docCategory !== category) return sendNotFoundPage(res, 'Документ не найден');

  const date = formatDateRu(row.doc_date);
  const content = renderDocumentSidebar(docCategory) +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">' + escapeHtml(row.title) + '</h2>' +
    '<div class="news-detail">' +
    (date ? '\n<div class="news-date-time">' + escapeHtml(date) + '</div>' : '') +
    (row.description
      ? '\n<p>' + escapeHtml(row.description).replace(/\n/g, '<br>') + '</p>'
      : '') +
    (row.file_url
      ? '\n<p><b>Файлы для скачивания</b>:&nbsp;<a href="' + escapeHtml(row.file_url) +
        '" target="_blank" rel="noopener">Загрузить</a></p>'
      : '') +
    '\n</div>' +
    '<p><a href="/documents/">Все документы</a></p>' +
    '</div></div>';

  return res.type('html').send(renderLayout(
    row.title,
    truncateText(stripHtml(row.description || row.title), 200),
    content
  ));
}

// показываю список домов в управлении
async function renderHousesList(req, res) {
  const result = await db.query(
    'SELECT id, slug, address, title, image_url FROM houses WHERE is_published = 1 ' +
    'ORDER BY sort_order ASC, id ASC'
  );
  const rows = result[0];
  let tableHtml = '';
  if (rows.length) {
    let cells = '';
    rows.forEach(function (row, index) {
      if (index % 2 === 0) {
        if (index > 0) cells += '</tr>\n';
        cells += '<tr>\n';
      }
      const address = row.address || '';
      cells += '\t<td width="50%">\n' +
        ' <a class="house-link" href="/houses/' + escapeHtml(row.slug) + '/">' +
        formatHouseAddressHtml(address) + '<br>\n' +
        (row.image_url
          ? ' <img class="house-thumb" width="160" alt="' + escapeHtml(address) +
            '" src="' + escapeHtml(row.image_url) + '" height="160" title="' + escapeHtml(address) + '">'
          : '') +
        '</a>\n\t</td>\n';
      if (index === rows.length - 1) {
        if (rows.length % 2 === 1) {
          cells += '\t<td width="50%">\n\t</td>\n';
        }
        cells += '</tr>\n';
      }
    });
    tableHtml = '<table class="houses" style="width: 90%; border: 0px;">\n<tbody>\n' + cells + '</tbody>\n</table>';
  } else {
    tableHtml = '<p>Домов пока нет.</p>';
  }

  const content =
    '<style type="text/css">#content #left, #content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 10px; }</style>' +
    '<div id="middle"><div class="column-in">' +
    '<h2><em>Дома</em> в управлении</h2>\n' +
    tableHtml +
    '</div></div>';

  return res.type('html').send(renderLayout(
    'Дома в управлении — УК «Победа»',
    'Многоквартирные дома в управлении ООО «УК «ПОБЕДА»',
    content
  ));
}

// показываю страницу дома со списком документов
async function renderHouseDetail(req, res) {
  const slug = String(req.params.slug || '').trim();
  const result = await db.query(
    'SELECT id, slug, address, title, image_url, year_built, floors, total_area, cadastral_number ' +
    'FROM houses WHERE slug = ? AND is_published = 1 LIMIT 1', [slug]
  );
  const house = result[0][0];
  if (!house) return sendNotFoundPage(res, 'Дом не найден');

  const docsResult = await db.query(
    'SELECT title, file_url FROM house_documents WHERE house_id = ? ORDER BY sort_order ASC, id ASC',
    [house.id]
  );
  const docs = docsResult[0];
  const pageTitle = houseTitle(house);
  const address = house.address || '';

  const fieldRows = [
    ['Год постройки', house.year_built || ''],
    ['Количество этажей', house.floors || ''],
    ['Общая площадь дома, м²', house.total_area || ''],
    ['Кадастровый номер', house.cadastral_number || '']
  ].map(function (pair) {
    return '\t\t<tr>\n' +
      '\t\t\t<td style="padding: 10px 5px 10px 5px;"><span style="font-size: 11pt;">' + escapeHtml(pair[0]) + ' </span></td>\n' +
      '\t\t\t<td><span style="font-size: 11pt;">' + escapeHtml(pair[1]) + '</span></td>\n' +
      '\t\t</tr>\n';
  }).join('');

  let docsHtml = '<p>Документы не добавлены.</p>';
  if (docs.length) {
    docsHtml = '<ul>\n' + docs.map(function (doc) {
      const link = doc.file_url
        ? '<a title="Скачать" target="_blank" rel="noopener" href="' + escapeHtml(doc.file_url) + '">' +
          escapeHtml(doc.title) + '</a>'
        : escapeHtml(doc.title);
      return '\t<li style="padding-bottom: 20px;"><span style="font-size: 11pt;">' + link + '</span></li>\n';
    }).join('') + '</ul>';
  }

  const content =
    '<style type="text/css">#content #left, #content #right {display: none;} ' +
    '#content #middle { margin: 0 0 0 10px; }</style>' +
    '<div id="middle"><div class="column-in">' +
    '<h2 id="pagetitle">' + escapeHtml(pageTitle) + '</h2>' +
    '<table align="center" class="mkddet" style="width: 100%;">\n<tbody>\n<tr>\n' +
    '\t<td valign="top" width="33%" style="padding: 10px 10px 10px 0px;">\n' +
    (house.image_url
      ? ' <img class="house-photo" width="100%" alt="' + escapeHtml(address) +
        '" src="' + escapeHtml(house.image_url) + '" title="' + escapeHtml(address) + '" align="middle">\n'
      : ' <p>Фото не загружено.</p>\n') +
    '\t</td>\n' +
    '\t<td valign="top" width="33%" style="padding: 10px;">\n' +
    '\t\t<h3><b>О доме</b></h3>\n <br>\n' +
    '\t\t<table border="1" style="width: 100%;">\n\t\t<tbody>\n' + fieldRows +
    '\t\t</tbody>\n\t\t</table>\n <br>\n\t</td>\n' +
    '\t<td valign="top" width="33%" style="padding: 10px 0px 10px 10px;">\n' +
    '\t\t<h3><b>Документы</b></h3>\n' + docsHtml + '\t</td>\n' +
    '</tr>\n<tr>\n' +
    '\t<td>\n\t\t<p style="text-align: center; font-size: 11pt">' +
    ' <a href="/personal/" class="btn btn-red">Войти в личный кабинет</a></p>\n\t</td>\n' +
    '\t<td>\n\t\t<p style="text-align: center; font-size: 11pt">' +
    ' <a href="/personal/" title="Список должников доступен в личном кабинете" class="btn btn-dark">Смотреть список должников</a></p>\n\t</td>\n' +
    '\t<td>\n\t\t<p style="text-align: center; font-size: 11pt">' +
    ' <a href="/houses/" class="btn btn-green">Вернуться к списку домов</a></p>\n\t</td>\n' +
    '</tr>\n</tbody>\n</table>' +
    '</div></div>';

  return res.type('html').send(renderLayout(pageTitle, pageTitle, content));
}

app.get(['/news', '/news/', '/news/index.html'], renderNewsList);
app.get('/news/:id.html', renderNewsDetail);
app.get(['/documents', '/documents/', '/documents/index.html'], function (req, res) {
  return renderDocumentsList(req, res, null);
});
app.get(['/documents/:category/', '/documents/:category/index.html'], function (req, res, next) {
  const category = DOCUMENT_CATEGORY_BY_SEGMENT[req.params.category];
  if (!category) return next();
  return renderDocumentsList(req, res, category);
});
app.get('/documents/:category/:id.html', function (req, res, next) {
  const category = DOCUMENT_CATEGORY_BY_SEGMENT[req.params.category];
  if (!category) return next();
  if (req.params.id === 'index') return renderDocumentsList(req, res, category);
  return renderDocumentDetail(req, res, category, req.params.id);
});
app.get(['/houses', '/houses/', '/houses/index.html'], renderHousesList);
app.get(['/houses/:slug/', '/houses/:slug/index.html', '/houses/:slug'], renderHouseDetail);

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

// ------------------------------------------------------ админка: новости ----

// проверяю данные новости из формы
function parseNewsPayload(body, existing) {
  const base = existing || {};
  const title = body.title !== undefined ? String(body.title || '').trim() : String(base.title || '');
  const dateRaw = body.news_date !== undefined
    ? String(body.news_date || '').trim()
    : String(base.news_date || '');
  const excerpt = body.excerpt !== undefined ? String(body.excerpt || '') : String(base.excerpt || '');
  const content = body.content !== undefined ? String(body.content || '') : String(base.content || '');
  const isPublished = body.is_published !== undefined
    ? toFlag(body.is_published, 1)
    : (base.is_published !== undefined ? (base.is_published ? 1 : 0) : 1);

  if (!title) return { error: 'Укажите заголовок новости' };
  if (title.length > 500) return { error: 'Заголовок новости слишком длинный' };
  if (dateRaw && !isValidSqlDate(dateRaw)) return { error: 'Некорректная дата новости' };
  if (!content.trim()) return { error: 'Введите текст новости' };

  return {
    data: {
      title: title,
      news_date: dateRaw || null,
      excerpt: excerpt,
      content: content,
      is_published: isPublished
    }
  };
}

// получаю все новости для админки
app.get('/api/admin/news', requireAdmin, async (req, res) => {
  const result = await db.query(
    "SELECT id, title, DATE_FORMAT(news_date, '%Y-%m-%d') AS news_date, excerpt, content, " +
    'is_published, created_at, updated_at FROM news ' +
    'ORDER BY (news_date IS NULL), news_date DESC, id DESC'
  );
  const items = result[0].map(function (row) {
    row.is_published = !!row.is_published;
    return row;
  });
  return res.json({ ok: true, news: items });
});

// создаю новость
app.post('/api/admin/news', requireAdmin, async (req, res) => {
  const parsed = parseNewsPayload(req.body, null);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  const result = await db.query(
    'INSERT INTO news (title, news_date, excerpt, content, is_published) VALUES (?, ?, ?, ?, ?)',
    [data.title, data.news_date, data.excerpt, data.content, data.is_published]
  );
  await refreshContentIndex();
  const item = await getAdminNews(result[0].insertId);
  return res.status(201).json({ ok: true, item: item });
});

// изменяю новость
app.patch('/api/admin/news/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const existing = await getAdminNews(id);
  if (!existing) return res.status(404).json({ ok: false, error: 'Новость не найдена' });

  const parsed = parseNewsPayload(req.body, existing);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  await db.query(
    'UPDATE news SET title = ?, news_date = ?, excerpt = ?, content = ?, is_published = ? WHERE id = ?',
    [data.title, data.news_date, data.excerpt, data.content, data.is_published, id]
  );
  await refreshContentIndex();
  const item = await getAdminNews(id);
  return res.json({ ok: true, item: item });
});

// удаляю новость
app.delete('/api/admin/news/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const result = await db.query('DELETE FROM news WHERE id = ?', [id]);
  if (!result[0].affectedRows) {
    return res.status(404).json({ ok: false, error: 'Новость не найдена' });
  }
  await refreshContentIndex();
  return res.json({ ok: true });
});

// ---------------------------------------------------- админка: отчётность ----

// проверяю данные документа из формы
function parseDocumentPayload(body, existing) {
  const base = existing || {};
  const category = body.category !== undefined ? String(body.category || '').trim() : String(base.category || '');
  const title = body.title !== undefined ? String(body.title || '').trim() : String(base.title || '');
  const dateRaw = body.doc_date !== undefined
    ? String(body.doc_date || '').trim()
    : String(base.doc_date || '');
  const fileUrl = body.file_url !== undefined ? String(body.file_url || '').trim() : String(base.file_url || '');
  const description = body.description !== undefined ? String(body.description || '') : String(base.description || '');
  const isPublished = body.is_published !== undefined
    ? toFlag(body.is_published, 1)
    : (base.is_published !== undefined ? (base.is_published ? 1 : 0) : 1);

  if (!Object.prototype.hasOwnProperty.call(DOCUMENT_CATEGORIES, category)) {
    return { error: 'Выберите категорию отчётности' };
  }
  if (!title) return { error: 'Укажите название документа' };
  if (title.length > 500) return { error: 'Название документа слишком длинное' };
  if (!isValidSqlDate(dateRaw)) return { error: 'Укажите корректную дату документа' };
  if (fileUrl.length > 1000) return { error: 'Ссылка на файл слишком длинная' };
  if (!isAllowedUrl(fileUrl)) {
    return { error: 'Ссылка на файл должна начинаться с / или http(s)://' };
  }

  return {
    data: {
      category: category,
      title: title,
      doc_date: dateRaw,
      file_url: fileUrl,
      description: description,
      is_published: isPublished
    }
  };
}

// получаю все документы для админки
app.get('/api/admin/documents', requireAdmin, async (req, res) => {
  const result = await db.query(
    "SELECT id, category, title, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, file_url, " +
    'description, is_published, created_at, updated_at FROM documents ORDER BY doc_date DESC, id DESC'
  );
  const items = result[0].map(function (row) {
    row.is_published = !!row.is_published;
    row.url = documentUrl(row.category, row.id);
    return row;
  });
  return res.json({ ok: true, documents: items });
});

// создаю документ
app.post('/api/admin/documents', requireAdmin, async (req, res) => {
  const parsed = parseDocumentPayload(req.body, null);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  const result = await db.query(
    'INSERT INTO documents (category, title, doc_date, file_url, description, is_published) VALUES (?, ?, ?, ?, ?, ?)',
    [data.category, data.title, data.doc_date, data.file_url, data.description, data.is_published]
  );
  await refreshContentIndex();
  const item = await getAdminDocument(result[0].insertId);
  return res.status(201).json({ ok: true, item: item });
});

// изменяю документ
app.patch('/api/admin/documents/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const existing = await getAdminDocument(id);
  if (!existing) return res.status(404).json({ ok: false, error: 'Документ не найден' });

  const parsed = parseDocumentPayload(req.body, existing);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  await db.query(
    'UPDATE documents SET category = ?, title = ?, doc_date = ?, file_url = ?, description = ?, is_published = ? WHERE id = ?',
    [data.category, data.title, data.doc_date, data.file_url, data.description, data.is_published, id]
  );
  await refreshContentIndex();
  const item = await getAdminDocument(id);
  return res.json({ ok: true, item: item });
});

// удаляю документ
app.delete('/api/admin/documents/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const result = await db.query('DELETE FROM documents WHERE id = ?', [id]);
  if (!result[0].affectedRows) {
    return res.status(404).json({ ok: false, error: 'Документ не найден' });
  }
  await refreshContentIndex();
  return res.json({ ok: true });
});

// --------------------------------------------------------- админка: дома ----

// проверяю список документов дома
function parseHouseDocuments(rawDocs) {
  if (!Array.isArray(rawDocs)) return { error: 'Некорректный список документов дома' };
  if (rawDocs.length > 100) return { error: 'Слишком много документов у дома' };
  const docs = [];
  for (let i = 0; i < rawDocs.length; i += 1) {
    const item = rawDocs[i] || {};
    const title = String(item.title || '').trim();
    const fileUrl = String(item.file_url || '').trim();
    if (!title && !fileUrl) continue;
    if (!title) return { error: 'Укажите название документа дома №' + (i + 1) };
    if (title.length > 500) return { error: 'Название документа дома слишком длинное' };
    if (fileUrl.length > 1000) return { error: 'Ссылка на документ дома слишком длинная' };
    if (!isAllowedUrl(fileUrl)) {
      return { error: 'Ссылка на документ дома должна начинаться с / или http(s)://' };
    }
    docs.push({ title: title, file_url: fileUrl, sort_order: docs.length + 1 });
  }
  return { data: docs };
}

// проверяю данные дома из формы
function parseHousePayload(body, existing) {
  const base = existing || {};
  let slug = body.slug !== undefined ? String(body.slug || '').trim() : String(base.slug || '');
  const address = body.address !== undefined ? String(body.address || '').trim() : String(base.address || '');
  const title = body.title !== undefined ? String(body.title || '').trim() : String(base.title || '');
  const imageUrl = body.image_url !== undefined ? String(body.image_url || '').trim() : String(base.image_url || '');
  const yearBuilt = body.year_built !== undefined ? String(body.year_built || '').trim() : String(base.year_built || '');
  const floors = body.floors !== undefined ? String(body.floors || '').trim() : String(base.floors || '');
  const totalArea = body.total_area !== undefined ? String(body.total_area || '').trim() : String(base.total_area || '');
  const cadastralNumber = body.cadastral_number !== undefined
    ? String(body.cadastral_number || '').trim()
    : String(base.cadastral_number || '');
  let sortOrder = base.sort_order !== undefined ? Number(base.sort_order || 0) : 0;
  if (body.sort_order !== undefined) {
    const parsedSort = parseInt(body.sort_order, 10);
    sortOrder = Number.isFinite(parsedSort) ? parsedSort : 0;
  }
  const isPublished = body.is_published !== undefined
    ? toFlag(body.is_published, 1)
    : (base.is_published !== undefined ? (base.is_published ? 1 : 0) : 1);

  if (!address) return { error: 'Укажите адрес дома' };
  if (address.length > 255) return { error: 'Адрес дома слишком длинный' };
  if (!slug) slug = makeHouseSlug(address);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(slug)) {
    return { error: 'URL-идентификатор дома: латиница, цифры, дефис и подчёркивание, до 120 символов' };
  }
  if (title.length > 255) return { error: 'Заголовок страницы дома слишком длинный' };
  if (imageUrl.length > 500) return { error: 'Ссылка на фото слишком длинная' };
  if (!isAllowedUrl(imageUrl)) {
    return { error: 'Ссылка на фото должна начинаться с / или http(s)://' };
  }
  if (yearBuilt.length > 20 || floors.length > 20) return { error: 'Слишком длинные характеристики дома' };
  if (totalArea.length > 40 || cadastralNumber.length > 80) {
    return { error: 'Слишком длинные характеристики дома' };
  }

  let documents = null;
  if (body.documents !== undefined) {
    const parsedDocs = parseHouseDocuments(body.documents);
    if (parsedDocs.error) return parsedDocs;
    documents = parsedDocs.data;
  }

  return {
    data: {
      slug: slug,
      address: address,
      title: title,
      image_url: imageUrl,
      year_built: yearBuilt,
      floors: floors,
      total_area: totalArea,
      cadastral_number: cadastralNumber,
      sort_order: sortOrder,
      is_published: isPublished
    },
    documents: documents
  };
}

// получаю все дома с документами для админки
app.get('/api/admin/houses', requireAdmin, async (req, res) => {
  const result = await db.query(
    'SELECT id, slug, address, title, image_url, year_built, floors, total_area, cadastral_number, ' +
    'sort_order, is_published, created_at, updated_at FROM houses ORDER BY sort_order ASC, id ASC'
  );
  const docsResult = await db.query(
    'SELECT id, house_id, title, file_url, sort_order FROM house_documents ORDER BY house_id ASC, sort_order ASC, id ASC'
  );
  const docsByHouse = {};
  docsResult[0].forEach(function (doc) {
    if (!docsByHouse[doc.house_id]) docsByHouse[doc.house_id] = [];
    docsByHouse[doc.house_id].push(doc);
  });
  const items = result[0].map(function (row) {
    row.is_published = !!row.is_published;
    row.documents = docsByHouse[row.id] || [];
    return row;
  });
  return res.json({ ok: true, houses: items });
});

// создаю дом с документами
app.post('/api/admin/houses', requireAdmin, async (req, res) => {
  const parsed = parseHousePayload(req.body, null);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  const documents = parsed.documents || [];

  const duplicate = await db.query('SELECT id FROM houses WHERE slug = ? LIMIT 1', [data.slug]);
  if (duplicate[0].length) {
    return res.status(409).json({ ok: false, error: 'Дом с таким URL-идентификатором уже существует' });
  }

  const connection = await db.getConnection();
  let houseId = 0;
  try {
    await connection.beginTransaction();
    const result = await connection.query(
      `INSERT INTO houses
        (slug, address, title, image_url, year_built, floors, total_area, cadastral_number, sort_order, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.slug, data.address, data.title, data.image_url, data.year_built,
        data.floors, data.total_area, data.cadastral_number, data.sort_order, data.is_published
      ]
    );
    houseId = result[0].insertId;
    for (const doc of documents) {
      await connection.query(
        'INSERT INTO house_documents (house_id, title, file_url, sort_order) VALUES (?, ?, ?, ?)',
        [houseId, doc.title, doc.file_url, doc.sort_order]
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(function () {});
    throw error;
  } finally {
    connection.release();
  }

  await refreshContentIndex();
  const item = await getAdminHouse(houseId);
  return res.status(201).json({ ok: true, item: item });
});

// изменяю дом и его документы
app.patch('/api/admin/houses/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const existing = await getAdminHouse(id);
  if (!existing) return res.status(404).json({ ok: false, error: 'Дом не найден' });

  const parsed = parseHousePayload(req.body, existing);
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });
  const data = parsed.data;
  const duplicate = await db.query('SELECT id FROM houses WHERE slug = ? AND id <> ? LIMIT 1', [data.slug, id]);
  if (duplicate[0].length) {
    return res.status(409).json({ ok: false, error: 'Дом с таким URL-идентификатором уже существует' });
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      `UPDATE houses SET slug = ?, address = ?, title = ?, image_url = ?, year_built = ?, floors = ?,
        total_area = ?, cadastral_number = ?, sort_order = ?, is_published = ? WHERE id = ?`,
      [
        data.slug, data.address, data.title, data.image_url, data.year_built,
        data.floors, data.total_area, data.cadastral_number, data.sort_order, data.is_published, id
      ]
    );
    if (parsed.documents !== null) {
      await connection.query('DELETE FROM house_documents WHERE house_id = ?', [id]);
      for (const doc of parsed.documents) {
        await connection.query(
          'INSERT INTO house_documents (house_id, title, file_url, sort_order) VALUES (?, ?, ?, ?)',
          [id, doc.title, doc.file_url, doc.sort_order]
        );
      }
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(function () {});
    throw error;
  } finally {
    connection.release();
  }

  await refreshContentIndex();
  const item = await getAdminHouse(id);
  return res.json({ ok: true, item: item });
});

// удаляю дом вместе с документами
app.delete('/api/admin/houses/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const result = await db.query('DELETE FROM houses WHERE id = ?', [id]);
  if (!result[0].affectedRows) {
    return res.status(404).json({ ok: false, error: 'Дом не найден' });
  }
  await refreshContentIndex();
  return res.json({ ok: true });
});

// ---------------------------------------------------- админка: пользователи ----

// получаю список зарегистрированных пользователей
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  const result = await db.query(
    "SELECT id, login, email, full_name, phone, address, premises, account_number, role, is_active, " +
    "DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at FROM users ORDER BY id ASC"
  );
  return res.json({ ok: true, users: result[0].map(adminUserInfo) });
});

// изменяю пользователя, роль, активность или пароль
app.patch('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const target = await getUser(id);
  if (!target) return res.status(404).json({ ok: false, error: 'Пользователь не найден' });

  const login = req.body.login !== undefined ? String(req.body.login || '').trim() : target.login;
  const email = req.body.email !== undefined ? String(req.body.email || '').trim().toLowerCase() : target.email;
  const fullName = req.body.full_name !== undefined ? String(req.body.full_name || '').trim() : target.full_name;
  const phone = req.body.phone !== undefined ? String(req.body.phone || '').trim() : target.phone;
  const address = req.body.address !== undefined ? String(req.body.address || '').trim() : target.address;
  const premises = req.body.premises !== undefined ? String(req.body.premises || '').trim() : target.premises;
  const accountNumber = req.body.account_number !== undefined
    ? String(req.body.account_number || '').trim()
    : target.account_number;
  const role = req.body.role !== undefined ? String(req.body.role || '').trim() : target.role;
  const isActive = req.body.is_active !== undefined ? toFlag(req.body.is_active, target.is_active) : target.is_active;
  const password = req.body.password !== undefined ? String(req.body.password || '') : '';

  if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(login)) {
    return res.status(400).json({ ok: false, error: 'Логин: 3–64 символа, латиница, цифры, . _ -' });
  }
  if (!isEmail(email)) return res.status(400).json({ ok: false, error: 'Укажите корректный e-mail' });
  if (phone && !isPhone(phone)) return res.status(400).json({ ok: false, error: 'Некорректный телефон' });
  if (role !== 'user' && role !== 'admin') {
    return res.status(400).json({ ok: false, error: 'Некорректная роль пользователя' });
  }
  if (password && (password.length < 6 || password.length > 72)) {
    return res.status(400).json({ ok: false, error: 'Пароль должен содержать от 6 до 72 символов' });
  }
  if (target.id === req.user.id && role !== 'admin') {
    return res.status(400).json({ ok: false, error: 'Нельзя снять роль администратора с собственной учётной записи' });
  }
  if (target.id === req.user.id && !isActive) {
    return res.status(400).json({ ok: false, error: 'Нельзя заблокировать собственную учётную запись' });
  }

  const wasActiveAdmin = target.role === 'admin' && target.is_active;
  const staysActiveAdmin = role === 'admin' && isActive;
  if (wasActiveAdmin && !staysActiveAdmin) {
    const others = await db.query(
      "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?",
      [target.id]
    );
    if (!Number(others[0][0].total || 0)) {
      return res.status(400).json({ ok: false, error: 'Необходимо сохранить хотя бы одного активного администратора' });
    }
  }

  const duplicate = await db.query(
    'SELECT id FROM users WHERE (login = ? OR email = ?) AND id <> ? LIMIT 1',
    [login, email, target.id]
  );
  if (duplicate[0].length) {
    return res.status(409).json({ ok: false, error: 'Пользователь с таким логином или e-mail уже существует' });
  }

  let sql = 'UPDATE users SET login = ?, email = ?, full_name = ?, phone = ?, address = ?, premises = ?, ' +
    'account_number = ?, role = ?, is_active = ?';
  const params = [login, email, fullName, phone, address, premises, accountNumber, role, isActive];
  if (password) {
    const hash = await bcrypt.hash(password, 10);
    sql += ', password_hash = ?';
    params.push(hash);
  }
  sql += ' WHERE id = ?';
  params.push(target.id);
  await db.query(sql, params);

  const updated = await getUser(target.id);
  return res.json({ ok: true, user: adminUserInfo(updated) });
});

// удаляю пользователя и обезличиваю его заявки и обращения
app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: 'Некорректный id' });
  }
  const target = await getUser(id);
  if (!target) return res.status(404).json({ ok: false, error: 'Пользователь не найден' });
  if (target.id === req.user.id) {
    return res.status(400).json({ ok: false, error: 'Нельзя удалить собственную учётную запись' });
  }
  if (target.role === 'admin' && target.is_active) {
    const others = await db.query(
      "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?",
      [target.id]
    );
    if (!Number(others[0][0].total || 0)) {
      return res.status(400).json({ ok: false, error: 'Нельзя удалить последнего активного администратора' });
    }
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query('UPDATE requests SET user_id = NULL, guest_token = NULL WHERE user_id = ?', [id]);
    await connection.query('UPDATE feedback SET user_id = NULL WHERE user_id = ?', [id]);
    for (const table of ['receipts', 'payments', 'meters', 'subscriptions']) {
      await connection.query('DELETE FROM ' + table + ' WHERE user_id = ?', [id]);
    }
    await connection.query('DELETE FROM users WHERE id = ?', [id]);
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(function () {});
    throw error;
  } finally {
    connection.release();
  }

  return res.json({ ok: true });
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
  refreshContentIndex();
});
