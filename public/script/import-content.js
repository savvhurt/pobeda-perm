require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_ORDER,
  decodeHtml,
  stripHtml,
  truncateText,
  sqlDateString,
  rebuildSiteIndex
} = require('../../lib/site-index');

const ROOT = path.join(__dirname, '..', '..');
const CONTENT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS news (
    id int(10) unsigned NOT NULL AUTO_INCREMENT,
    title varchar(500) NOT NULL,
    news_date date DEFAULT NULL,
    excerpt text,
    content mediumtext NOT NULL,
    is_published tinyint(1) NOT NULL DEFAULT 1,
    created_at datetime NOT NULL DEFAULT current_timestamp(),
    updated_at datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
    PRIMARY KEY (id),
    KEY idx_news_date (news_date),
    KEY idx_news_published (is_published)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS documents (
    id int(10) unsigned NOT NULL AUTO_INCREMENT,
    category varchar(32) NOT NULL,
    title varchar(500) NOT NULL,
    doc_date date NOT NULL,
    file_url varchar(1000) NOT NULL DEFAULT '',
    description text,
    is_published tinyint(1) NOT NULL DEFAULT 1,
    created_at datetime NOT NULL DEFAULT current_timestamp(),
    updated_at datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
    PRIMARY KEY (id),
    KEY idx_documents_category (category),
    KEY idx_documents_date (doc_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS houses (
    id int(10) unsigned NOT NULL AUTO_INCREMENT,
    slug varchar(120) NOT NULL,
    address varchar(255) NOT NULL,
    title varchar(255) NOT NULL DEFAULT '',
    image_url varchar(500) NOT NULL DEFAULT '',
    year_built varchar(20) NOT NULL DEFAULT '',
    floors varchar(20) NOT NULL DEFAULT '',
    total_area varchar(40) NOT NULL DEFAULT '',
    cadastral_number varchar(80) NOT NULL DEFAULT '',
    sort_order int(11) NOT NULL DEFAULT 0,
    is_published tinyint(1) NOT NULL DEFAULT 1,
    created_at datetime NOT NULL DEFAULT current_timestamp(),
    updated_at datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
    PRIMARY KEY (id),
    UNIQUE KEY uniq_houses_slug (slug),
    KEY idx_houses_sort (sort_order)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS house_documents (
    id int(10) unsigned NOT NULL AUTO_INCREMENT,
    house_id int(10) unsigned NOT NULL,
    title varchar(500) NOT NULL,
    file_url varchar(1000) NOT NULL DEFAULT '',
    sort_order int(11) NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_house_documents_house (house_id),
    CONSTRAINT fk_house_documents_house FOREIGN KEY (house_id) REFERENCES houses (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

const DOCUMENT_PREFIX_DIRS = {
  '/documents/dokumenty/': { category: 'documents', dir: 'public/html/all-documents/documents' },
  '/documents/tarify/': { category: 'tariffs', dir: 'public/html/all-documents/tariffs' },
  '/documents/regionalnyy-operator/': { category: 'regional_operator', dir: 'public/html/all-documents/regional-operator' },
  '/documents/kapitalnyy-remont/': { category: 'major_overhaul', dir: 'public/html/all-documents/major-overhaul' }
};

// создаю новые таблицы контента при необходимости
async function ensureTables(connection) {
  for (const sql of CONTENT_SCHEMA) {
    await connection.query(sql);
  }
}

// читаю файл относительно корня проекта
function readProjectFile(relativePath) {
  const filePath = path.join(ROOT, relativePath);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

// извлекаю заголовок страницы из HTML
function extractPageTitle(html) {
  const match = html.match(/<h2 id="pagetitle">([\s\S]*?)<\/h2>/);
  return match ? stripHtml(match[1]) : '';
}

// извлекаю дату публикации из HTML
function extractNewsDate(html) {
  const match = html.match(/<div class="news-date-time">([\s\S]*?)<\/div>/);
  return match ? sqlDateString(stripHtml(match[1])) : '';
}

// извлекаю содержимое новости из HTML
function extractNewsContent(html) {
  const marker = '<div class="news-detail">';
  const start = html.indexOf(marker);
  if (start === -1) return '<p>Материал временно недоступен</p>';
  const linkMarker = '<p><a href="/news/">Все новости</a></p>';
  const end = html.indexOf(linkMarker, start + marker.length);
  let inner = end === -1
    ? html.slice(start + marker.length)
    : html.slice(start + marker.length, end);
  inner = inner.replace(/\s*<\/div>\s*$/, '');
  inner = inner.replace(/^\s*<div class="news-date-time">[\s\S]*?<\/div>/, '');
  return inner.trim();
}

// извлекаю ссылку на файл документа
function extractDocumentFileUrl(html) {
  const start = html.indexOf('<div class="news-detail">');
  if (start === -1) return '';
  const end = html.indexOf('<p><a href="/documents/">Все документы</a></p>', start);
  const segment = end === -1 ? html.slice(start) : html.slice(start, end);
  const match = segment.match(/<a[^>]+href="([^"]+)"/);
  if (!match) return '';
  const href = decodeHtml(match[1]).trim();
  if (!href) return '';
  if (/^(https?:)?\/\//i.test(href) || href.startsWith('/')) return href;
  return '/pdfs/' + href;
}

// извлекаю текстовое описание документа
function extractDocumentDescription(html) {
  const start = html.indexOf('<div class="news-detail">');
  if (start === -1) return '';
  const end = html.indexOf('<p><a href="/documents/">Все документы</a></p>', start);
  let segment = end === -1 ? html.slice(start) : html.slice(start, end);
  const ulMarker = segment.indexOf('<b>Файлы для скачивания</b>');
  if (ulMarker !== -1) segment = segment.slice(0, ulMarker);
  segment = segment.replace(/<div class="news-detail">/, '');
  segment = segment.replace(/<div class="news-date-time">[\s\S]*?<\/div>/, '');
  segment = segment.replace(/Дата изменения:[\s\S]*?<br\s*\/?>/i, '');
  const text = stripHtml(segment);
  return text && text !== 'Дата изменения:' ? text : '';
}

// разбираю таблицу характеристик дома
function extractHouseFields(html) {
  const start = html.indexOf('<div id="middle"><div class="column-in">');
  if (start === -1) return {};
  const result = {};
  const heading = html.slice(start).match(/<h3><b>О (?:доме|здании)<\/b><\/h3>[\s\S]*?<table[^>]*>([\s\S]*?)<\/table>/);
  if (!heading) return result;
  const rows = heading[1].match(/<tr>([\s\S]*?)<\/tr>/g) || [];
  rows.forEach(function (rowHtml) {
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(function (m) {
      return stripHtml(m[1]);
    });
    if (cells.length < 2) return;
    const label = cells[0].replace(/\s+/g, ' ').trim();
    const value = cells[1].replace(/\s+/g, ' ').trim();
    if (label === 'Год постройки') result.year_built = value;
    else if (label === 'Количество этажей') result.floors = value;
    else if (label.indexOf('Общая площадь дома') === 0) result.total_area = value;
    else if (label === 'Кадастровый номер') result.cadastral_number = value === '-' ? '' : value;
  });
  return result;
}

// извлекаю документы дома из HTML
function extractHouseDocuments(html, slug) {
  const start = html.indexOf('<h3><b>Документы</b></h3>');
  if (start === -1) return [];
  const listMatch = html.slice(start).match(/<ul>([\s\S]*?)<\/ul>/);
  if (!listMatch) return [];
  const docs = [];
  for (const match of listMatch[1].matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    let href = decodeHtml(match[1]).trim();
    if (!href) continue;
    if (!/^(https?:)?\/\//i.test(href) && !href.startsWith('/')) {
      href = '/pdfs/' + slug + '/' + href;
    }
    docs.push({
      title: stripHtml(match[2]),
      file_url: href
    });
  }
  return docs;
}

// собираю данные новостей из статических страниц
function parseNews(siteIndex) {
  const items = [];
  const seen = new Set();
  (siteIndex.news || []).forEach(function (item) {
    const match = String(item.url || '').match(/^\/news\/(\d+)\.html$/);
    if (!match || seen.has(match[1])) return;
    seen.add(match[1]);
    const id = Number(match[1]);
    const html = readProjectFile('public/html/news/' + id + '.html');
    if (!html) return;
    const content = extractNewsContent(html);
    const title = extractPageTitle(html) || item.title || 'Новость №' + id;
    const date = extractNewsDate(html) || sqlDateString(item.date);
    const text = stripHtml(content);
    items.push({
      id: id,
      title: title,
      news_date: date || null,
      excerpt: truncateText(text, 400),
      content: content
    });
  });
  return items;
}

// собираю данные документов из статических страниц
function parseDocuments(siteIndex) {
  const items = [];
  const seen = new Set();
  const sources = [];
  Object.keys(siteIndex.documents || {}).forEach(function (key) {
    if (key === '/documents/') return;
    (siteIndex.documents[key] || []).forEach(function (item) {
      sources.push(item);
    });
  });
  sources.forEach(function (item) {
    const prefix = Object.keys(DOCUMENT_PREFIX_DIRS).find(function (p) {
      return String(item.url || '').indexOf(p) === 0;
    });
    if (!prefix || seen.has(item.url)) return;
    seen.add(item.url);
    const match = String(item.url).match(/\/(\d+)\.html$/);
    if (!match) return;
    const id = Number(match[1]);
    const info = DOCUMENT_PREFIX_DIRS[prefix];
    const relativeFile = info.dir + '/' + match[1] + '.html';
    const html = readProjectFile(relativeFile);
    if (!html) return;
    const title = extractPageTitle(html) || item.title || 'Документ №' + id;
    const date = extractNewsDate(html) || sqlDateString(item.date);
    items.push({
      id: id,
      category: info.category,
      title: title,
      doc_date: date || '2019-04-19',
      file_url: extractDocumentFileUrl(html),
      description: extractDocumentDescription(html)
    });
  });
  return items;
}

// собираю данные домов из статических страниц
function parseHouses() {
  const housesIndex = readProjectFile('public/html/houses/index.html');
  const order = [];
  for (const match of housesIndex.matchAll(/class="house-link" href="\/houses\/([^/]+)\/"/g)) {
    if (order.indexOf(match[1]) === -1) order.push(match[1]);
  }
  const housesDir = path.join(ROOT, 'public/html/houses');
  fs.readdirSync(housesDir, { withFileTypes: true }).forEach(function (entry) {
    if (entry.isDirectory() && order.indexOf(entry.name) === -1) order.push(entry.name);
  });

  const houses = [];
  order.forEach(function (slug, index) {
    const html = readProjectFile('public/html/houses/' + slug + '/index.html');
    if (!html) return;
    const title = extractPageTitle(html) || 'МКД';
    const imgMatch = html.match(/<img[^>]+class="house-photo"[^>]*>/);
    let imageUrl = '';
    let address = '';
    if (imgMatch) {
      const src = imgMatch[0].match(/src="([^"]+)"/);
      const alt = imgMatch[0].match(/alt="([^"]+)"/);
      if (src) imageUrl = decodeHtml(src[1]);
      if (alt) address = stripHtml(decodeHtml(alt[1]));
    }
    if (!address) address = title.replace(/^МКД\s+/i, '');
    const fields = extractHouseFields(html);
    houses.push({
      slug: slug,
      address: address,
      title: title,
      image_url: imageUrl,
      year_built: fields.year_built || '',
      floors: fields.floors || '',
      total_area: fields.total_area || '',
      cadastral_number: fields.cadastral_number || '',
      sort_order: index + 1,
      documents: extractHouseDocuments(html, slug)
    });
  });
  return houses;
}

// импортирую весь существующий контент в базу данных
async function importContent(pool, force) {
  const connection = await pool.getConnection();
  try {
    await ensureTables(connection);

    const counts = {};
    for (const table of ['news', 'documents', 'houses', 'house_documents']) {
      const result = await connection.query('SELECT COUNT(*) AS total FROM ' + table);
      counts[table] = Number(result[0][0].total || 0);
    }
    if (!force && (counts.news || counts.documents || counts.houses)) {
      console.log('Таблицы контента уже заполнены. Для повторного импорта запустите с --force.');
      return;
    }

    let siteIndex = { news: [], documents: {} };
    try {
      siteIndex = JSON.parse(readProjectFile('public/data/site-index.json'));
    } catch (e) {
      console.warn('Не удалось прочитать site-index.json, использую только HTML-файлы.');
    }

    const news = parseNews(siteIndex);
    const documents = parseDocuments(siteIndex);
    const houses = parseHouses();

    if (force) {
      await connection.query('SET FOREIGN_KEY_CHECKS = 0');
      await connection.query('TRUNCATE TABLE house_documents');
      await connection.query('TRUNCATE TABLE houses');
      await connection.query('TRUNCATE TABLE documents');
      await connection.query('TRUNCATE TABLE news');
      await connection.query('SET FOREIGN_KEY_CHECKS = 1');
    }

    await connection.beginTransaction();

    for (const item of news) {
      await connection.query(
        'INSERT INTO news (id, title, news_date, excerpt, content, is_published) VALUES (?, ?, ?, ?, ?, 1)',
        [item.id, item.title, item.news_date, item.excerpt, item.content]
      );
    }

    for (const item of documents) {
      await connection.query(
        'INSERT INTO documents (id, category, title, doc_date, file_url, description, is_published) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [item.id, item.category, item.title, item.doc_date, item.file_url, item.description]
      );
    }

    for (const house of houses) {
      const result = await connection.query(
        `INSERT INTO houses
          (slug, address, title, image_url, year_built, floors, total_area, cadastral_number, sort_order, is_published)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          house.slug, house.address, house.title, house.image_url,
          house.year_built, house.floors, house.total_area, house.cadastral_number, house.sort_order
        ]
      );
      const houseId = result[0].insertId;
      for (let i = 0; i < house.documents.length; i += 1) {
        const doc = house.documents[i];
        await connection.query(
          'INSERT INTO house_documents (house_id, title, file_url, sort_order) VALUES (?, ?, ?, ?)',
          [houseId, doc.title, doc.file_url, i + 1]
        );
      }
    }

    await connection.commit();
    console.log('Импортировано: новостей ' + news.length + ', документов ' + documents.length + ', домов ' + houses.length + '.');

    await rebuildSiteIndex(pool);
    console.log('Индекс сайта пересобран.');
  } catch (error) {
    await connection.rollback().catch(function () {});
    throw error;
  } finally {
    connection.release();
  }
}

// запускаю импорт при вызове из командной строки
async function main() {
  const force = process.argv.indexOf('--force') !== -1;
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT || 3306)
  });
  try {
    await importContent(pool, force);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(function (error) {
    console.error('Ошибка импорта:', error.message);
    process.exit(1);
  });
}

module.exports = { importContent, ensureTables };
