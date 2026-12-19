const fs = require('fs');
const path = require('path');

// описание категорий отчётности и их адресов
const DOCUMENT_CATEGORIES = {
  documents: {
    label: 'Документы',
    segment: 'dokumenty',
    indexKey: '/documents/dokumenty/'
  },
  tariffs: {
    label: 'Тарифы',
    segment: 'tarify',
    indexKey: '/documents/tarify/'
  },
  regional_operator: {
    label: 'Региональный оператор',
    segment: 'regionalnyy-operator',
    indexKey: '/documents/regionalnyy-operator/'
  },
  major_overhaul: {
    label: 'Капитальный ремонт',
    segment: 'kapitalnyy-remont',
    indexKey: '/documents/kapitalnyy-remont/'
  }
};

const DOCUMENT_CATEGORY_ORDER = ['documents', 'tariffs', 'regional_operator', 'major_overhaul'];
const DOCUMENT_CATEGORY_BY_SEGMENT = {};
DOCUMENT_CATEGORY_ORDER.forEach(function (key) {
  DOCUMENT_CATEGORY_BY_SEGMENT[DOCUMENT_CATEGORIES[key].segment] = key;
});

const SITE_INDEX_PATH = path.join(__dirname, '..', 'public', 'data', 'site-index.json');

// экранирую HTML
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// раскодирую HTML-сущности
function decodeHtml(value) {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    laquo: '«',
    raquo: '»',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    copy: '©'
  };
  return String(value == null ? '' : value)
    .replace(/&#x([0-9a-f]+);/gi, function (m, code) {
      return String.fromCharCode(parseInt(code, 16));
    })
    .replace(/&#(\d+);/g, function (m, code) {
      return String.fromCharCode(parseInt(code, 10));
    })
    .replace(/&([a-z]+);/gi, function (m, name) {
      return Object.prototype.hasOwnProperty.call(named, name.toLowerCase()) ? named[name.toLowerCase()] : m;
    });
}

// убираю HTML-теги из текста для поиска
function stripHtml(value) {
  return decodeHtml(String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

// обрезаю текст до нужной длины
function truncateText(value, maxLength) {
  const text = String(value || '');
  const limit = maxLength || 1000;
  return text.length > limit ? text.slice(0, limit) : text;
}

// добавляю ноль в начало строки
function padNumber(value) {
  return String(value).padStart(2, '0');
}

// привожу дату к формату YYYY-MM-DD
function sqlDateString(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
    const ru = value.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (ru) return ru[3] + '-' + ru[2] + '-' + ru[1];
  }
  const date = value instanceof Date ? value : new Date(value);
  if (isNaN(date.getTime())) return '';
  return date.getFullYear() + '-' + padNumber(date.getMonth() + 1) + '-' + padNumber(date.getDate());
}

// показываю дату в формате ДД.ММ.ГГГГ
function formatDateRu(value) {
  const date = sqlDateString(value);
  if (!date) return '';
  const parts = date.split('-');
  return parts[2] + '.' + parts[1] + '.' + parts[0];
}

// превращаю дату в строку для сортировки
function dateSort(value) {
  const date = sqlDateString(value);
  return date ? date.replace(/-/g, '') : '00000000';
}

// собираю адрес документа
function documentUrl(category, id) {
  const info = DOCUMENT_CATEGORIES[category] || DOCUMENT_CATEGORIES.documents;
  return '/documents/' + info.segment + '/' + id + '.html';
}

// собираю ключ списка документов для категории
function documentIndexKey(category) {
  if (category && DOCUMENT_CATEGORIES[category]) return DOCUMENT_CATEGORIES[category].indexKey;
  return '/documents/';
}

// собираю заголовок страницы дома
function houseTitle(house) {
  if (house.title) return house.title;
  return 'МКД ' + (house.address || '');
}

// пересобираю индекс сайта для поиска и списков
async function rebuildSiteIndex(db, options) {
  const settings = options || {};
  const indexPath = settings.indexPath || SITE_INDEX_PATH;

  let baseIndex = { pages: [] };
  try {
    baseIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  } catch (e) {
    baseIndex = { pages: [] };
  }

  const staticPages = (baseIndex.pages || []).filter(function (page) {
    const url = String(page.url || '');
    if (/^\/news\/[^/]+\.html$/i.test(url)) return false;
    if (/^\/documents\/[^/]+\/[^/]+\.html$/i.test(url)) return false;
    if (/^\/houses\/[^/]+\/(?:index\.html)?$/i.test(url)) return false;
    return true;
  });

  const newsResult = await db.query(
    "SELECT id, title, DATE_FORMAT(news_date, '%Y-%m-%d') AS news_date, excerpt, content " +
    'FROM news WHERE is_published = 1 ORDER BY (news_date IS NULL), news_date DESC, id DESC'
  );
  const newsRows = newsResult[0] || [];
  const newsPages = [];
  const newsList = [];

  newsRows.forEach(function (row) {
    const date = formatDateRu(row.news_date);
    const sort = dateSort(row.news_date);
    const url = '/news/' + row.id + '.html';
    const excerpt = row.excerpt ? String(row.excerpt) : '';
    const searchText = truncateText(stripHtml(row.title + ' ' + date + ' ' + (excerpt || row.content)), 1000);
    newsList.push({
      url: url,
      title: row.title,
      date: date,
      sort: sort,
      text: searchText
    });
    newsPages.push({
      url: url,
      title: row.title,
      date: date,
      sort: sort,
      type: 'news',
      text: searchText
    });
  });

  const documentsResult = await db.query(
    "SELECT id, category, title, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, file_url, description " +
    'FROM documents WHERE is_published = 1 ORDER BY doc_date DESC, id DESC'
  );
  const documentRows = documentsResult[0] || [];
  const documentPages = [];
  const documentsLists = { '/documents/': [] };
  DOCUMENT_CATEGORY_ORDER.forEach(function (key) {
    documentsLists[DOCUMENT_CATEGORIES[key].indexKey] = [];
  });

  documentRows.forEach(function (row) {
    const category = DOCUMENT_CATEGORIES[row.category] ? row.category : 'documents';
    const date = formatDateRu(row.doc_date);
    const sort = dateSort(row.doc_date);
    const url = documentUrl(category, row.id);
    const description = row.description ? String(row.description) : '';
    const searchText = truncateText(stripHtml(row.title + ' ' + date + ' ' + description + ' ' +
      DOCUMENT_CATEGORIES[category].label), 1000);
    const listItem = {
      url: url,
      title: row.title,
      date: date,
      sort: sort,
      text: searchText
    };
    documentsLists['/documents/'].push(listItem);
    documentsLists[DOCUMENT_CATEGORIES[category].indexKey].push(listItem);
    documentPages.push({
      url: url,
      title: row.title,
      date: date,
      sort: sort,
      type: 'document',
      text: searchText
    });
  });

  const housesResult = await db.query(
    'SELECT id, slug, address, title, year_built, floors, total_area, cadastral_number ' +
    'FROM houses WHERE is_published = 1 ORDER BY sort_order ASC, id ASC'
  );
  const houseRows = housesResult[0] || [];
  const houseDocsResult = await db.query(
    'SELECT house_id, title FROM house_documents ORDER BY house_id ASC, sort_order ASC, id ASC'
  );
  const houseDocs = {};
  (houseDocsResult[0] || []).forEach(function (row) {
    if (!houseDocs[row.house_id]) houseDocs[row.house_id] = [];
    houseDocs[row.house_id].push(row.title);
  });

  const housePages = houseRows.map(function (row) {
    const title = houseTitle(row);
    const docsText = (houseDocs[row.id] || []).join(' ');
    const text = truncateText(stripHtml([
      title,
      'Год постройки ' + (row.year_built || ''),
      'Количество этажей ' + (row.floors || ''),
      'Общая площадь дома, м² ' + (row.total_area || ''),
      'Кадастровый номер ' + (row.cadastral_number || ''),
      'Документы ' + docsText
    ].join(' ')), 1000);
    return {
      url: '/houses/' + row.slug + '/',
      title: title,
      date: '',
      sort: '00000000',
      type: 'page',
      text: text
    };
  });

  const index = {
    pages: staticPages.concat(newsPages, documentPages, housePages),
    news: newsList,
    documents: documentsLists
  };

  await fs.promises.mkdir(path.dirname(indexPath), { recursive: true });
  const tempPath = indexPath + '.tmp';
  await fs.promises.writeFile(tempPath, JSON.stringify(index));
  await fs.promises.rename(tempPath, indexPath);
  return index;
}

module.exports = {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_ORDER,
  DOCUMENT_CATEGORY_BY_SEGMENT,
  SITE_INDEX_PATH,
  escapeHtml,
  decodeHtml,
  stripHtml,
  truncateText,
  sqlDateString,
  formatDateRu,
  dateSort,
  documentUrl,
  documentIndexKey,
  houseTitle,
  rebuildSiteIndex
};
