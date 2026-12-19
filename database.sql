SET NAMES utf8mb4;

DROP TABLE IF EXISTS house_documents;
DROP TABLE IF EXISTS houses;
DROP TABLE IF EXISTS news;
DROP TABLE IF EXISTS documents;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS receipts;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS meters;
DROP TABLE IF EXISTS subscriptions;
DROP TABLE IF EXISTS requests;
DROP TABLE IF EXISTS feedback;

-- Таблицы из старых версий проекта, которые больше не используются
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS consents;
DROP TABLE IF EXISTS site_content;
DROP TABLE IF EXISTS password_resets;

-- ---------------------------------------------------------------- users ----
CREATE TABLE users (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  login varchar(64) NOT NULL,
  email varchar(190) NOT NULL,
  password_hash varchar(255) NOT NULL,
  full_name varchar(190) NOT NULL DEFAULT '',
  phone varchar(40) NOT NULL DEFAULT '',
  address varchar(255) NOT NULL DEFAULT '',
  premises varchar(40) NOT NULL DEFAULT '',
  account_number varchar(64) NOT NULL DEFAULT '',
  role enum('user','admin') NOT NULL DEFAULT 'user',
  is_active tinyint(1) NOT NULL DEFAULT 1,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  UNIQUE KEY login (login),
  UNIQUE KEY email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------- receipts ----
CREATE TABLE receipts (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  user_id int(10) unsigned NOT NULL,
  account_number varchar(64) NOT NULL DEFAULT '',
  period varchar(20) NOT NULL,
  items longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(items)),
  total decimal(12,2) NOT NULL DEFAULT 0.00,
  paid tinyint(1) NOT NULL DEFAULT 0,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_receipts_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------- payments ----
CREATE TABLE payments (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  user_id int(10) unsigned NOT NULL,
  account_number varchar(64) NOT NULL DEFAULT '',
  receipt_type enum('MAIN','FINES_MAIN','OVERHAUL','FINES_OVERHAUL') NOT NULL DEFAULT 'MAIN',
  amount decimal(12,2) NOT NULL DEFAULT 0.00,
  status varchar(20) NOT NULL DEFAULT 'completed',
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_payments_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- meters ----
CREATE TABLE meters (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  user_id int(10) unsigned NOT NULL,
  account_number varchar(64) NOT NULL DEFAULT '',
  type enum('cold_water','hot_water','electricity','gas') NOT NULL,
  serial varchar(64) NOT NULL DEFAULT '',
  previous_value decimal(12,2) NOT NULL DEFAULT 0.00,
  current_value decimal(12,2) NOT NULL DEFAULT 0.00,
  period varchar(20) NOT NULL,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_meters_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -------------------------------------------------------- subscriptions ----
CREATE TABLE subscriptions (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  user_id int(10) unsigned NOT NULL,
  channel enum('email','sms') NOT NULL,
  enabled tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_user_channel (user_id, channel)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- news ----
CREATE TABLE news (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------- documents ----
CREATE TABLE documents (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- houses ----
CREATE TABLE houses (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------ house_documents ----
CREATE TABLE house_documents (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  house_id int(10) unsigned NOT NULL,
  title varchar(500) NOT NULL,
  file_url varchar(1000) NOT NULL DEFAULT '',
  sort_order int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_house_documents_house (house_id),
  CONSTRAINT fk_house_documents_house FOREIGN KEY (house_id) REFERENCES houses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------- requests ----
CREATE TABLE requests (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  number varchar(120) NOT NULL,
  user_id int(10) unsigned DEFAULT NULL,
  guest_token varchar(64) DEFAULT NULL,
  address varchar(255) NOT NULL,
  premises varchar(40) NOT NULL DEFAULT '',
  account_number varchar(64) NOT NULL,
  description text NOT NULL,
  contact_person varchar(190) NOT NULL DEFAULT '',
  phone varchar(40) NOT NULL DEFAULT '',
  email varchar(190) NOT NULL DEFAULT '',
  desired_date varchar(20) NOT NULL DEFAULT '',
  time_from varchar(10) NOT NULL DEFAULT '',
  time_to varchar(10) NOT NULL DEFAULT '',
  status enum('new','in_progress','done','cancelled') NOT NULL DEFAULT 'new',
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  updated_at datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_requests_user (user_id),
  KEY idx_requests_guest (guest_token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------- feedback ----
CREATE TABLE feedback (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  user_id int(10) unsigned DEFAULT NULL,
  name varchar(190) NOT NULL,
  email varchar(190) NOT NULL,
  message text NOT NULL,
  ip varchar(64) NOT NULL DEFAULT '',
  url varchar(255) NOT NULL DEFAULT '',
  consent tinyint(1) NOT NULL DEFAULT 0,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
--  Демо-данные
-- ============================================================================

-- Пароли: admin123 и demo123
INSERT INTO users
  (id, login, email, password_hash, full_name, phone, address, premises, account_number, role, is_active, created_at)
VALUES
  (1, 'admin', 'admin@pobeda-perm.ru',
   '$2b$10$j0C2vlh5cjfhFcPYBKQwZewfWA4X997d2mSgv7ELQQyi7XUHcyc9.',
   'Администратор', '203-35-03', 'ул. Пермская, д. 64', '-', '-', 'admin', 1, '2026-12-02 09:08:08'),
  (2, 'demo', 'demo@pobeda-perm.ru',
   '$2b$10$W.zWmKRK.xUi.eHN2eDxk.QwE4nDudazfLoWSi0u/v/hiJnPXuG3K',
   'Иванов Иван Иванович', '+7 (999) 123-45-67', 'ул. Пермская, д. 46', '56', '12548667861', 'user', 1, '2026-12-02 09:08:08');

-- Квитанции демо-пользователя за последние 6 месяцев
INSERT INTO receipts (user_id, account_number, period, items, total, paid, created_at) VALUES
  (2, '12548667861', '07.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 1, '2026-07-05 10:00:00'),
  (2, '12548667861', '08.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 1, '2026-08-05 10:00:00'),
  (2, '12548667861', '09.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 1, '2026-09-05 10:00:00'),
  (2, '12548667861', '10.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 1, '2026-10-05 10:00:00'),
  (2, '12548667861', '11.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 0, '2026-11-05 10:00:00'),
  (2, '12548667861', '12.2026',
   '[{"name":"Содержание жилого помещения","amount":1980.5},{"name":"Отопление","amount":1420.3},{"name":"Холодное водоснабжение","amount":412.8},{"name":"Горячее водоснабжение","amount":635.4},{"name":"Водоотведение","amount":288.9},{"name":"Электроснабжение (ОДН)","amount":156.2}]',
   4894.10, 0, '2026-12-05 10:00:00');

-- История платежей
INSERT INTO payments (user_id, account_number, receipt_type, amount, status, created_at) VALUES
  (2, '12548667861', 'MAIN', 4894.10, 'completed', '2026-07-10 12:00:00'),
  (2, '12548667861', 'MAIN', 4894.10, 'completed', '2026-08-10 12:00:00'),
  (2, '12548667861', 'MAIN', 4894.10, 'completed', '2026-09-10 12:00:00'),
  (2, '12548667861', 'MAIN', 4894.10, 'completed', '2026-10-10 12:00:00');

-- Счётчики
INSERT INTO meters (user_id, account_number, type, serial, previous_value, current_value, period) VALUES
  (2, '12548667861', 'cold_water', 'SN-123456', 120.00, 132.00, '12.2026'),
  (2, '12548667861', 'hot_water', 'SN-654321', 85.00, 91.00, '12.2026'),
  (2, '12548667861', 'electricity', 'SN-777888', 15420.00, 15780.00, '12.2026');

-- Подписки
INSERT INTO subscriptions (user_id, channel, enabled) VALUES
  (2, 'email', 1),
  (2, 'sms', 0);

-- Пример заявки в личном кабинете
INSERT INTO requests
  (id, number, user_id, guest_token, address, premises, account_number, description,
   contact_person, phone, email, desired_date, time_from, time_to, status, created_at)
VALUES
  (3, 'З-000003', 2, NULL, 'ул. Пермская, д. 46', '56', '12548667861',
   'Не работает освещение в подъезде на третьем этаже.',
   'Иванов Иван Иванович', '+7 (999) 123-45-67', 'demo@pobeda-perm.ru',
   '05.12.2026', '10:00', '14:00', 'in_progress', '2026-12-02 22:18:17');
