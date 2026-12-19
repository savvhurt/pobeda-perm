(function () {
  'use strict';

  const MONTHS = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
  ];

  const STATUS_LABELS = {
    new: 'Новая',
    in_progress: 'В работе',
    done: 'Выполнена',
    cancelled: 'Отменена'
  };

  const ADMIN_ACTIONS = {
    new: 'Новая',
    in_progress: 'В работу',
    done: 'Выполнена',
    cancelled: 'Отменена'
  };

  const METER_TYPES = {
    cold_water: 'Холодная вода',
    hot_water: 'Горячая вода',
    electricity: 'Электроэнергия',
    gas: 'Газ'
  };

  const state = {
    user: null,
    index: null
  };

  // helpers

  // ищу один элемент
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  // ищу все элементы
  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  // экранирую HTML
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // добавляю ноль в начало
  function pad(value) {
    return String(value).padStart(2, '0');
  }

  // беру значение поля формы
  function val(form, name) {
    const field = form.elements ? form.elements[name] : null;
    return field ? String(field.value || '').trim() : '';
  }

  /* Собирает значения полей формы в объект для JSON-запроса. */
  // собираю значения полей формы
  function formValues(form, names) {
    const data = {};
    names.forEach(function (name) {
      data[name] = val(form, name);
    });
    return data;
  }

  // проверяю, стоит ли галочка
  function isChecked(form, name) {
    const field = form.elements ? form.elements[name] : null;
    return !!(field && field.checked);
  }

  // превращаю дату из базы в Date
  function parseSqlDate(value) {
    if (!value) return null;
    const date = new Date(String(value).replace(' ', 'T'));
    return isNaN(date.getTime()) ? null : date;
  }

  // форматирую сумму в рублях
  function formatMoney(value) {
    const number = Number(value || 0);
    try {
      return number.toLocaleString('ru-RU', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }) + ' ₽';
    } catch (e) {
      return number.toFixed(2) + ' ₽';
    }
  }

  // показываю дату и время по-русски
  function formatDateTimeRu(value) {
    const date = parseSqlDate(value);
    if (!date) return String(value || '');
    return date.getDate() + ' ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear() +
      ' г. ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }

  // показываю короткую дату
  function formatShortDate(value) {
    const date = parseSqlDate(value);
    if (!date) return String(value || '');
    return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear();
  }

  // рисую значок статуса
  function statusBadge(status) {
    const key = status || 'new';
    return '<span class="status-badge status-' + escapeHtml(key) + '">' +
      escapeHtml(STATUS_LABELS[key] || key) + '</span>';
  }

  // экранирую спецсимволы для поиска
  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // загружаю индекс сайта для поиска
  function loadIndex() {
    // Индекс сайта нужен поиску и пагинации. Скачиваем его один раз и запоминаем.
    if (!state.index) {
      state.index = fetch('/data/site-index.json')
        .then(function (response) {
          if (!response.ok) throw new Error('Не удалось загрузить индекс');
          return response.json();
        })
        .catch(function (error) {
          // Если запрос не удался, не кэшируем ошибку — попробуем при следующем вызове.
          state.index = null;
          throw error;
        });
    }
    return state.index;
  }

  // toast

  // создаю контейнер для уведомлений
  function toastContainer() {
    let container = $('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  // показываю уведомление
  function toast(message, type) {
    const container = toastContainer();
    const item = document.createElement('div');
    item.className = 'toast ' + (type === 'error' ? 'toast-error' : 'toast-success');
    item.textContent = message;
    container.appendChild(item);
    setTimeout(function () {
      item.style.opacity = '0';
      item.style.transition = 'opacity .2s';
      setTimeout(function () {
        item.remove();
      }, 220);
    }, 4200);
  }

  // modal

  // создаю контейнер для модалок
  function modalRoot() {
    let root = $('#modal-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'modal-root';
      document.body.appendChild(root);
    }
    return root;
  }

  let activeModalClose = null;

  // закрываю модальное окно
  function closeModal() {
    if (activeModalClose) {
      const close = activeModalClose;
      activeModalClose = null;
      close();
    }
    const root = $('#modal-root');
    if (root) root.innerHTML = '';
  }

  // открываю модальное окно
  function openModal(html, options) {
    const settings = options || {};
    closeModal();
    const root = modalRoot();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const modal = document.createElement('div');
    modal.className = 'modal' + (settings.compact ? ' compact' : '');
    modal.innerHTML = '<button type="button" class="modal-close" aria-label="Закрыть">×</button>' + html;
    backdrop.appendChild(modal);
    root.appendChild(backdrop);

    // закрываю окно по Esc
    function onKey(event) {
      if (event.key === 'Escape') close();
    }
    // закрываю текущее окно
    function close() {
      backdrop.remove();
      document.removeEventListener('keydown', onKey);
      if (activeModalClose === close) activeModalClose = null;
    }
    activeModalClose = close;
    document.addEventListener('keydown', onKey);
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) close();
    });
    const closeButton = $('.modal-close', modal);
    if (closeButton) closeButton.addEventListener('click', close);

    const focusable = $('input:not([type="hidden"]), textarea, select, button:not(.modal-close)', modal);
    if (focusable) setTimeout(function () { focusable.focus(); }, 40);

    return { backdrop: backdrop, modal: modal, close: close };
  }

  // auth helpers

  // проверяю, вошёл ли пользователь
  async function refreshUser() {
    try {
      const response = await fetch('/api/auth/me');
      if (!response.ok) {
        state.user = null;
        return;
      }
      const data = await response.json();
      state.user = data && data.authenticated ? data.user : null;
    } catch (e) {
      state.user = null;
    }
  }

  // показываю вход или имя пользователя
  function renderAuthArea() {
    const box = $('#logged-as');
    if (!box) return;
    if (state.user) {
      const name = state.user.full_name || state.user.login;
      box.innerHTML =
        '<span class="user-name">' + escapeHtml(name) + '</span> · ' +
        '<a href="/personal/">Личный кабинет</a> · ' +
        (state.user.role === 'admin' ? '<a href="/admin/">Админ-панель</a> · ' : '') +
        '<a href="#" data-logout>Выйти</a>';
    } else {
      box.innerHTML = '<a href="#" data-login>Войти</a>';
    }
  }

  // выполняю действия после входа
  function afterAuth(user) {
    state.user = user || state.user;
    renderAuthArea();
    closeModal();
    toast('Вы вошли в личный кабинет');
    initPage();
  }

  // выхожу из личного кабинета
  async function doLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(function () {});
    state.user = null;
    renderAuthArea();
    toast('Вы вышли из личного кабинета');
    initPage();
  }

  // отправляю логин и пароль
  async function submitLogin(form, remember) {
    // Один вход для модального окна и для формы в личном кабинете.
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        login: val(form, 'login'),
        password: val(form, 'password'),
        remember: !!remember,
        guest_token: guestToken()
      })
    });
    const data = await response.json().catch(function () { return null; });
    if (!response.ok) {
      throw new Error((data && data.error) || 'Ошибка запроса');
    }
    afterAuth(data.user);
  }

  // рисую форму входа
  function loginFormHtml() {
    return '' +
      '<h2>Вход в личный кабинет</h2>' +
      '<p class="modal-subtitle">Введите логин или e-mail и пароль.</p>' +
      '<form id="auth-login-form">' +
        '<div class="form-grid">' +
          '<div class="field"><label>Логин или e-mail</label>' +
            '<input type="text" name="login" autocomplete="username" required></div>' +
          '<div class="field"><label>Пароль</label>' +
            '<input type="password" name="password" autocomplete="current-password" required></div>' +
        '</div>' +
        '<label class="consent-row"><input type="checkbox" name="remember"> Запомнить меня на этом компьютере</label>' +
        '<div class="form-message" data-error></div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-outline-green" data-switch-register>Регистрация</button>' +
          '<button type="submit" class="btn btn-green">Войти</button>' +
        '</div>' +
      '</form>' +
      '<p style="margin-bottom:0"><button type="button" class="link-button" data-forgot>Забыли свой пароль?</button></p>';
  }

  // рисую форму регистрации
  function registerFormHtml() {
    return '' +
      '<h2>Регистрация</h2>' +
      '<p class="modal-subtitle">Создайте аккаунт для доступа к личному кабинету и заявкам.</p>' +
      '<form id="auth-register-form">' +
        '<div class="form-grid">' +
          '<div class="field"><label>Логин <span class="required">*</span></label>' +
            '<input type="text" name="login" autocomplete="username" required></div>' +
          '<div class="field"><label>E-mail <span class="required">*</span></label>' +
            '<input type="email" name="email" autocomplete="email" required></div>' +
          '<div class="field"><label>Пароль <span class="required">*</span></label>' +
            '<input type="password" name="password" autocomplete="new-password" required></div>' +
          '<div class="field"><label>Повтор пароля <span class="required">*</span></label>' +
            '<input type="password" name="password2" autocomplete="new-password" required></div>' +
          '<div class="field"><label>ФИО</label><input type="text" name="full_name"></div>' +
          '<div class="field"><label>Телефон</label><input type="text" name="phone"></div>' +
          '<div class="field"><label>Адрес</label><input type="text" name="address"></div>' +
          '<div class="field"><label>Помещение</label><input type="text" name="premises"></div>' +
          '<div class="field"><label>Лицевой счёт</label><input type="text" name="account_number"></div>' +
        '</div>' +
        '<label class="consent-row"><input type="checkbox" name="consent" required> ' +
          'Я согласен(на) на обработку персональных данных в соответствии с ' +
          '<a href="/policy/" target="_blank" rel="noopener">политикой конфиденциальности</a></label>' +
        '<div class="form-message" data-error></div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-outline-green" data-switch-login>У меня есть аккаунт</button>' +
          '<button type="submit" class="btn btn-green">Зарегистрироваться</button>' +
        '</div>' +
      '</form>';
  }

  // открываю окно входа или регистрации
  function openAuthModal(mode) {
    const isRegister = mode === 'register';
    const modal = openModal(isRegister ? registerFormHtml() : loginFormHtml(), { compact: true });
    const form = $('#auth-' + (isRegister ? 'register' : 'login') + '-form', modal.modal);
    if (!form) return;

    const errorBox = $('[data-error]', form);

    // отправляю форму входа или регистрации
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (errorBox) errorBox.textContent = '';

      // Пока идёт запрос, кнопку отправки блокируем, чтобы не отправить форму дважды.
      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        if (isRegister) {
          if (val(form, 'password') !== val(form, 'password2')) {
            throw new Error('Пароли не совпадают');
          }
          if (!isChecked(form, 'consent')) {
            throw new Error('Необходимо согласие на обработку персональных данных');
          }
          const response = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign(
              formValues(form, [
                'login', 'email', 'password', 'full_name',
                'phone', 'address', 'premises', 'account_number'
              ]),
              { consent: true, guest_token: guestToken() }
            ))
          });
          const data = await response.json().catch(function () { return null; });
          if (!response.ok) {
            if (errorBox) errorBox.textContent = (data && data.error) || 'Ошибка запроса';
            return;
          }
          afterAuth(data.user);
        } else {
          await submitLogin(form, isChecked(form, 'remember'));
        }
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
        else toast(error.message, 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    const switchRegister = $('[data-switch-register]', form);
    if (switchRegister) switchRegister.addEventListener('click', function () { openAuthModal('register'); });
    const switchLogin = $('[data-switch-login]', form);
    if (switchLogin) switchLogin.addEventListener('click', function () { openAuthModal('login'); });
    const forgot = $('[data-forgot]', modal.modal);
    if (forgot) forgot.addEventListener('click', openForgotModal);
  }

  // открываю окно восстановления пароля
  function openForgotModal() {
    const modal = openModal(
      '<h2>Восстановление пароля</h2>' +
      '<p class="modal-subtitle">Укажите логин или e-mail, указанный при регистрации. Новый пароль придёт на e-mail.</p>' +
      '<form id="forgot-form">' +
        '<div class="field"><label>Логин или e-mail</label><input type="text" name="login" required></div>' +
        '<div class="form-message" data-error></div>' +
        '<div class="modal-actions"><button type="submit" class="btn btn-green">Продолжить</button></div>' +
      '</form>' +
      '<div data-forgot-result></div>',
      { compact: true }
    );
    const form = $('#forgot-form', modal.modal);
    const result = $('[data-forgot-result]', modal.modal);
    // отправляю логин для восстановления пароля
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const errorBox = $('[data-error]', form);
      if (errorBox) errorBox.textContent = '';
      try {
        const response = await fetch('/api/auth/forgot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ login: val(form, 'login') })
        });
        const data = await response.json().catch(function () { return null; });
        if (!response.ok) {
          if (errorBox) errorBox.textContent = (data && data.error) || 'Ошибка запроса';
          return;
        }
        form.style.display = 'none';
        if (data.demo_password) {
          result.innerHTML =
            '<p class="form-message success">' + escapeHtml(data.message) + '</p>' +
            '<p>Новый пароль: <b>' + escapeHtml(data.demo_password) + '</b></p>';
          return;
        }
        result.innerHTML = '<p class="form-message success">' +
          escapeHtml(data.message || 'Новый пароль отправлен на e-mail.') + '</p>';
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
      }
    });
  }

  // авторизация

  // нахожу центральную колонку
  function getMiddleColumn() {
    return $('#content #middle .column-in');
  }

  // вставляю HTML в центральную колонку
  function setMiddle(html) {
    const container = getMiddleColumn();
    if (container) container.innerHTML = html;
    return container;
  }

  // показываю форму входа в кабинете
  function renderPersonalAuth() {
    setMiddle(
      '<h2 id="pagetitle">Авторизация</h2>' +
      '<div class="bx-auth">' +
        '<p class="bx-auth-note">Пожалуйста, авторизуйтесь, чтобы открыть личный кабинет.</p>' +
        '<form id="inline-auth-form" class="auth-form">' +
          '<div class="field"><label>Логин или e-mail</label>' +
            '<input type="text" name="login" autocomplete="username" required></div>' +
          '<div class="field"><label>Пароль</label>' +
            '<input type="password" name="password" autocomplete="current-password" required></div>' +
          '<div class="form-message" data-error></div>' +
          '<div class="modal-actions" style="border:0;padding:0;justify-content:flex-start">' +
            '<button type="submit" class="btn btn-green">Войти</button>' +
            '<button type="button" class="btn btn-outline-green" data-open-register>Регистрация</button>' +
          '</div>' +
        '</form>' +
        '<p><button type="button" class="link-button" data-forgot>Забыли свой пароль?</button></p>' +
        '<p style="font-size:12px;color:#909090">Демо-доступ: <b>demo</b> / <b>demo123</b></p>' +
      '</div>'
    );

    const form = $('#inline-auth-form');
    if (!form) return;
    // отправляю вход из личного кабинета
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const errorBox = $('[data-error]', form);
      if (errorBox) errorBox.textContent = '';

      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        await submitLogin(form, false);
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
      } finally {
        if (submit) submit.disabled = false;
      }
    });
    const register = $('[data-open-register]');
    if (register) register.addEventListener('click', function () { openAuthModal('register'); });
    const forgot = $('[data-forgot]');
    if (forgot) forgot.addEventListener('click', openForgotModal);
  }

  // UI заявок

  // рисую карточку заявки
  function requestCardHtml(request) {
    const dateLine = request.desired_date
      ? 'Желаемая дата: ' + escapeHtml(request.desired_date) +
        (request.time_from || request.time_to
          ? ', ' + escapeHtml(request.time_from || '') + '–' + escapeHtml(request.time_to || '')
          : '')
      : '';
    return '' +
      '<div class="request-card">' +
        '<h3>Заявка ' + escapeHtml(request.number) + '</h3>' +
        '<div class="meta">' + statusBadge(request.status) +
          ' · ' + escapeHtml(formatDateTimeRu(request.created_at)) + '</div>' +
        '<p><b>Адрес:</b> ' + escapeHtml(request.address) +
          (request.premises ? ', помещение ' + escapeHtml(request.premises) : '') + '</p>' +
        '<p><b>Лицевой счёт:</b> ' + escapeHtml(request.account_number) + '</p>' +
        '<p>' + escapeHtml(request.description) + '</p>' +
        (dateLine ? '<div class="meta">' + dateLine + '</div>' : '') +
        (request.contact_person ? '<div class="meta">Контактное лицо: ' + escapeHtml(request.contact_person) + '</div>' : '') +
        (request.phone ? '<div class="meta">Телефон: ' + escapeHtml(request.phone) + '</div>' : '') +
        (request.email ? '<div class="meta">E-mail: ' + escapeHtml(request.email) + '</div>' : '') +
      '</div>';
  }

  // беру гостевой токен из браузера
  function guestToken() {
    try {
      return localStorage.getItem('pp_guest_token') || '';
    } catch (e) {
      return '';
    }
  }

  // сохраняю гостевой токен
  function saveGuestToken(token) {
    try {
      if (token) localStorage.setItem('pp_guest_token', token);
    } catch (e) {
      /* ignore */
    }
  }

  // ссылка на мои заявки (с гостевым токеном этого браузера)
  function myRequestsUrl() {
    const token = guestToken();
    return token ? '/api/requests?token=' + encodeURIComponent(token) : '/api/requests';
  }

  // открываю окно с моими заявками
  async function openMyRequestsModal() {
    const modal = openModal(
      '<h2>Мои заявки</h2>' +
      '<p class="modal-subtitle">Заявки, отправленные с этого устройства или из личного кабинета.</p>' +
      '<div data-requests-list><p>Загрузка…</p></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-green" data-new-request>Новая заявка</button>' +
      '</div>'
    );
    const list = $('[data-requests-list]', modal.modal);
    const newButton = $('[data-new-request]', modal.modal);
    if (newButton) newButton.addEventListener('click', openRequestModal);

    try {
      const token = guestToken();
      if (!state.user && !token) {
        list.innerHTML = '<p>На этом устройстве ещё нет заявок. Оставьте первую заявку.</p>';
        return;
      }
      const url = state.user
        ? myRequestsUrl()
        : '/api/requests/guest?token=' + encodeURIComponent(token);
      const response = await fetch(url);
      const data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
      const requests = (data && data.requests) || [];
      if (!requests.length) {
        list.innerHTML = '<p>Заявок пока нет.</p>';
        return;
      }
      list.innerHTML = requests.map(requestCardHtml).join('');
    } catch (error) {
      list.innerHTML = '<p class="form-message error">' + escapeHtml(error.message) + '</p>';
    }
  }

  // рисую форму новой заявки
  function requestFormHtml() {
    const user = state.user || {};
    return '' +
      '<h2>Новая заявка</h2>' +
      '<p class="modal-subtitle">Опишите проблему - сотрудники управляющей компании свяжутся с вами.</p>' +
      '<form id="request-form" novalidate>' +
        '<div class="form-grid" style="grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)">' +
          '<div class="field" data-field="address">' +
            '<label>Адрес <span class="required">*</span></label>' +
            '<input type="text" name="address" value="' + escapeHtml(user.address || '') + '">' +
            '<div class="field-error"></div>' +
          '</div>' +
          '<div class="field"><label>Помещение</label>' +
            '<input type="text" name="premises" value="' + escapeHtml(user.premises || '') + '"></div>' +
          '<div class="field" data-field="description">' +
            '<label>Описание <span class="required">*</span></label>' +
            '<textarea name="description" placeholder="Например: прорвало трубу, всё в воде"></textarea>' +
            '<div class="field-error"></div>' +
          '</div>' +
          '<div style="display:grid;gap:14px;align-content:start">' +
            '<div class="field" data-field="account_number">' +
              '<label>Лицевой счёт <span class="required">*</span></label>' +
              '<input type="text" name="account_number" value="' + escapeHtml(user.account_number || '') + '">' +
              '<div class="field-error"></div>' +
            '</div>' +
            '<div class="field"><label>Контактное лицо</label>' +
              '<input type="text" name="contact_person" value="' + escapeHtml(user.full_name || '') + '"></div>' +
            '<div class="field"><label>Телефон для связи</label>' +
              '<div class="phone-row">' +
                '<select class="flag-select" name="phone_country" aria-label="Код страны">' +
                  '<option value="+7">🇷🇺 +7</option>' +
                  '<option value="+375">🇧🇾 +375</option>' +
                  '<option value="+7">🇰🇿 +7</option>' +
                '</select>' +
                '<input type="tel" class="phone-input" name="phone" value="' + escapeHtml(user.phone || '') + '" placeholder="+7 (999) 123-45-67">' +
                '<button type="button" class="phone-call" title="Позвонить" aria-label="Позвонить">✆</button>' +
              '</div>' +
            '</div>' +
            '<div class="field"><label>E-mail</label>' +
              '<input type="email" name="email" value="' + escapeHtml(user.email || '') + '" placeholder="Укажите адрес электронной почты"></div>' +
          '</div>' +
          '<div class="field"><label>Желаемая дата и время</label>' +
            '<div class="time-row" style="gap:8px">' +
              '<input type="date" name="desired_date" style="width:auto;flex:1.25">' +
              '<span>с</span>' +
              '<input type="time" name="time_from" style="width:auto;flex:1">' +
              '<span>по</span>' +
              '<input type="time" name="time_to" style="width:auto;flex:1">' +
            '</div>' +
          '</div>' +
          '<div></div>' +
        '</div>' +
        '<label class="consent-row"><input type="checkbox" name="consent" required> ' +
          'Я согласен(на) на обработку персональных данных в соответствии с ' +
          '<a href="/policy/" target="_blank" rel="noopener">политикой конфиденциальности</a></label>' +
        '<div class="form-message" data-error></div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-outline-green" data-my-requests>Мои заявки</button>' +
          '<button type="submit" class="btn btn-green">Отправить заявку</button>' +
        '</div>' +
      '</form>';
  }

  // убираю старые ошибки формы
  function clearFormErrors(form) {
    $$('.has-error', form).forEach(function (field) { field.classList.remove('has-error'); });
    $$('.field-error', form).forEach(function (field) { field.textContent = ''; });
    const message = $('[data-error]', form);
    if (message) message.textContent = '';
  }

  // показываю ошибку у поля
  function fieldError(form, name, message) {
    const field = $('[data-field="' + name + '"]', form);
    if (!field) return;
    field.classList.add('has-error');
    const error = $('.field-error', field);
    if (error) error.textContent = message;
  }

  // открываю окно новой заявки
  function openRequestModal() {
    const modal = openModal(requestFormHtml());
    const form = $('#request-form', modal.modal);
    if (!form) return;

    const myRequests = $('[data-my-requests]', form);
    if (myRequests) myRequests.addEventListener('click', openMyRequestsModal);

    const callButton = $('.phone-call', form);
    if (callButton) {
      callButton.addEventListener('click', function () {
        const phone = val(form, 'phone').replace(/[^\d+]/g, '');
        if (phone) window.location.href = 'tel:' + phone;
      });
    }

    // отправляю заявку
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      clearFormErrors(form);
      const errorBox = $('[data-error]', form);
      const from = val(form, 'time_from');
      const to = val(form, 'time_to');
      let hasErrors = false;

      if (!val(form, 'address')) {
        fieldError(form, 'address', 'Укажите адрес');
        hasErrors = true;
      }
      if (!val(form, 'account_number')) {
        fieldError(form, 'account_number', 'Укажите лицевой счёт');
        hasErrors = true;
      }
      if (!val(form, 'description')) {
        fieldError(form, 'description', 'Опишите проблему');
        hasErrors = true;
      }
      if (!isChecked(form, 'consent')) {
        if (errorBox) errorBox.textContent = 'Необходимо согласие на обработку персональных данных';
        hasErrors = true;
      }
      if (from && to && to <= from) {
        if (errorBox) errorBox.textContent = 'Время «по» должно быть позже времени «с»';
        hasErrors = true;
      }
      if (hasErrors) return;

      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        const response = await fetch('/api/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign(
            formValues(form, [
              'address', 'premises', 'account_number', 'description', 'contact_person',
              'phone', 'email', 'desired_date', 'time_from', 'time_to'
            ]),
            { consent: true, guest_token: guestToken() }
          ))
        });
        const data = await response.json().catch(function () { return null; });
        if (!response.ok) {
          const message = (data && data.error) || 'Ошибка запроса';
          if (errorBox) errorBox.textContent = message;
          else toast(message, 'error');
          return;
        }
        if (data.guest_token) saveGuestToken(data.guest_token);
        showRequestSuccess(modal, data.request);
        toast('Заявка принята');
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
        else toast(error.message, 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  // показываю успешную отправку заявки
  function showRequestSuccess(modal, request) {
    modal.modal.innerHTML =
      '<button type="button" class="modal-close" aria-label="Закрыть">×</button>' +
      '<h2>Заявка от ' + escapeHtml(formatDateTimeRu(request.created_at)) + '</h2>' +
      '<p class="modal-subtitle">Номер заявки: <b>' + escapeHtml(request.number) + '</b>. ' +
        'Сохраните его, чтобы уточнить статус.</p>' +
      '<h3>Детали заявки</h3>' +
      requestCardHtml(request) +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-outline-green" data-my-requests>Мои заявки</button>' +
        '<button type="button" class="btn btn-green" data-close>Закрыть</button>' +
      '</div>';

    const closeButton = $('.modal-close', modal.modal);
    if (closeButton) closeButton.addEventListener('click', modal.close);
    const myRequests = $('[data-my-requests]', modal.modal);
    if (myRequests) myRequests.addEventListener('click', openMyRequestsModal);
    const close = $('[data-close]', modal.modal);
    if (close) close.addEventListener('click', modal.close);
  }

  // добавляю кнопку «Оставить заявку»
  function initRequestFab() {
    if ($('#request-fab')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'request-fab';
    button.className = 'request-fab';
    button.textContent = 'Оставить заявку';
    button.addEventListener('click', openRequestModal);
    document.body.appendChild(button);

    const footer = $('#footer');
    if (footer && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(function (entries) {
        document.body.classList.toggle('footer-in-view', entries[0].isIntersecting);
      }, { rootMargin: '0px 0px -24px 0px', threshold: 0 });
      observer.observe(footer);
    }
  }

  // account pages

  // рисую данные личного кабинета
  function accountTableHtml(user, stats) {
    return '' +
      '<div class="account-panel">' +
        '<h3 class="alt">Общая информация</h3>' +
        '<table class="data-table">' +
          '<tr><td><b>Логин</b></td><td>' + escapeHtml(user.login) + '</td></tr>' +
          '<tr><td><b>ФИО</b></td><td>' + escapeHtml(user.full_name || '—') + '</td></tr>' +
          '<tr><td><b>E-mail</b></td><td>' + escapeHtml(user.email) + '</td></tr>' +
          '<tr><td><b>Телефон</b></td><td>' + escapeHtml(user.phone || '—') + '</td></tr>' +
          '<tr><td><b>Адрес</b></td><td>' + escapeHtml(user.address || '—') + '</td></tr>' +
          '<tr><td><b>Помещение</b></td><td>' + escapeHtml(user.premises || '—') + '</td></tr>' +
          '<tr><td><b>Лицевой счёт</b></td><td>' + escapeHtml(user.account_number || '—') + '</td></tr>' +
          '<tr><td><b>В личном кабинете с</b></td><td>' + escapeHtml(formatShortDate(user.created_at)) + '</td></tr>' +
        '</table>' +
      '</div>' +
      '<div class="account-panel">' +
        '<h3 class="alt">Начисления</h3>' +
        '<p><b>Задолженность:</b> ' + formatMoney(stats.debt) +
          (stats.unpaid_count ? ' <span class="status-badge status-new">' + stats.unpaid_count + ' квит.</span>' : '') + '</p>' +
        '<p><b>Всего оплачено:</b> ' + formatMoney(stats.paid_total) + '</p>' +
        (stats.last_payment ? '<p class="meta">Последний платёж: ' + escapeHtml(formatDateTimeRu(stats.last_payment)) + '</p>' : '') +
      '</div>' +
      '<div class="account-panel">' +
        '<h3 class="alt">Мои заявки</h3>' +
        '<div data-account-requests><p>Загрузка…</p></div>' +
        '<hr>' +
        '<p><button type="button" class="btn btn-green" data-new-request>Оставить заявку</button> ' +
          '<a class="btn btn-outline-green" href="/personal/requests/">Все заявки</a></p>' +
      '</div>' +
      '<div class="modal-actions" style="justify-content:flex-start">' +
        (user.role === 'admin' ? '<a class="btn btn-green" href="/admin/">Админ-панель</a>' : '') +
        '<button type="button" class="btn btn-outline-green" data-edit-profile>Редактировать данные</button>' +
        '<button type="button" class="btn btn-outline-green" data-logout>Выйти</button>' +
      '</div>';
  }

  // открываю страницу личного кабинета
  async function renderAccountPage() {
    setMiddle('<h2 id="pagetitle">Личный кабинет</h2><p>Загрузка…</p>');

    let account;
    try {
      const response = await fetch('/api/account');
      const data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        if (response.status === 401) {
          renderPersonalAuth();
        } else {
          setMiddle('<h2 id="pagetitle">Личный кабинет</h2><p class="form-message error">' +
            escapeHtml((data && data.error) || 'Ошибка запроса') + '</p>');
        }
        return;
      }
      account = data;
    } catch (error) {
      setMiddle('<h2 id="pagetitle">Личный кабинет</h2><p class="form-message error">' + escapeHtml(error.message) + '</p>');
      return;
    }

    let requestsData = { requests: [] };
    try {
      const response = await fetch(myRequestsUrl());
      if (response.ok) requestsData = (await response.json()) || { requests: [] };
    } catch (e) {
      // Список заявок не критичен для страницы - оставляем пустой.
    }
    const requests = requestsData.requests || [];
    setMiddle('<h2 id="pagetitle">Личный кабинет</h2>' + accountTableHtml(account.user, account.stats));

    const middle = getMiddleColumn();
    const box = middle ? $('[data-account-requests]', middle) : null;
    if (box) {
      box.innerHTML = requests.length
        ? requests.slice(0, 5).map(requestCardHtml).join('')
        : '<p>Вы ещё не отправляли заявки.</p>';
    }
    const newButton = middle ? $('[data-new-request]', middle) : null;
    if (newButton) newButton.addEventListener('click', openRequestModal);
    const edit = middle ? $('[data-edit-profile]', middle) : null;
    if (edit) edit.addEventListener('click', function () { openProfileModal(account.user); });
    const logout = middle ? $('[data-logout]', middle) : null;
    if (logout) logout.addEventListener('click', doLogout);
  }

  // показываю страницу со всеми моими заявками
  async function renderMyRequestsPage() {
    setMiddle(
      '<h2 id="pagetitle">Мои заявки</h2>' +
      '<p class="modal-subtitle">Все заявки, отправленные из личного кабинета или с этого браузера.</p>' +
      '<div class="account-panel">' +
        '<div data-my-requests-page><p>Загрузка…</p></div>' +
      '</div>' +
      '<div class="modal-actions" style="justify-content:flex-start">' +
        '<button type="button" class="btn btn-green" data-new-request>Оставить заявку</button>' +
      '</div>'
    );
    const middle = getMiddleColumn();
    const box = middle ? $('[data-my-requests-page]', middle) : null;
    const newButton = middle ? $('[data-new-request]', middle) : null;
    if (newButton) newButton.addEventListener('click', openRequestModal);

    try {
      const response = await fetch(myRequestsUrl());
      const data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        if (response.status === 401) {
          renderPersonalAuth();
          return;
        }
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
      const requests = (data && data.requests) || [];
      if (!box) return;
      box.innerHTML = requests.length
        ? requests.map(requestCardHtml).join('')
        : '<p>Заявок пока нет. Нажмите «Оставить заявку», чтобы отправить первую.</p>';
    } catch (error) {
      if (box) box.innerHTML = '<p class="form-message error">' + escapeHtml(error.message) + '</p>';
    }
  }

  // открываю окно редактирования профиля
  function openProfileModal(user) {
    const modal = openModal(
      '<h2>Редактирование данных</h2>' +
      '<form id="profile-form">' +
        '<div class="form-grid" style="grid-template-columns:1fr 1fr">' +
          '<div class="field"><label>ФИО</label><input type="text" name="full_name" value="' + escapeHtml(user.full_name || '') + '"></div>' +
          '<div class="field"><label>Телефон</label><input type="text" name="phone" value="' + escapeHtml(user.phone || '') + '"></div>' +
          '<div class="field"><label>E-mail</label><input type="email" name="email" value="' + escapeHtml(user.email || '') + '"></div>' +
          '<div class="field"><label>Адрес</label><input type="text" name="address" value="' + escapeHtml(user.address || '') + '"></div>' +
          '<div class="field"><label>Помещение</label><input type="text" name="premises" value="' + escapeHtml(user.premises || '') + '"></div>' +
          '<div class="field"><label>Лицевой счёт</label><input type="text" name="account_number" value="' + escapeHtml(user.account_number || '') + '"></div>' +
        '</div>' +
        '<div class="form-message" data-error></div>' +
        '<div class="modal-actions"><button type="submit" class="btn btn-green">Сохранить</button></div>' +
      '</form>',
      { compact: true }
    );
    const form = $('#profile-form', modal.modal);
    // сохраняю профиль
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const errorBox = $('[data-error]', form);
      if (errorBox) errorBox.textContent = '';

      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        const response = await fetch('/api/account', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formValues(form, ['full_name', 'phone', 'email', 'address', 'premises', 'account_number']))
        });
        const data = await response.json().catch(function () { return null; });
        if (!response.ok) {
          if (errorBox) errorBox.textContent = (data && data.error) || 'Ошибка запроса';
          return;
        }
        state.user = data.user;
        renderAuthArea();
        modal.close();
        toast('Данные сохранены');
        renderAccountPage();
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  // circulating sheet

  // открываю оборотную ведомость
  async function renderCirculatingSheet() {
    setMiddle('<h2 id="pagetitle">Оборотная ведомость</h2><p>Загрузка…</p>');

    let data;
    try {
      const response = await fetch('/api/receipts');
      data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
    } catch (error) {
      setMiddle('<h2 id="pagetitle">Оборотная ведомость</h2><p class="form-message error">' + escapeHtml(error.message) + '</p>');
      return;
    }

    let paymentsData = { payments: [] };
    try {
      const response = await fetch('/api/payments');
      if (response.ok) paymentsData = (await response.json()) || { payments: [] };
    } catch (e) {
      // История платежей не критична — показываем пустую таблицу.
    }
    const receipts = data.receipts || [];
    const payments = paymentsData.payments || [];
    const rows = receipts.map(function (receipt) {
      return '<tr>' +
        '<td>' + escapeHtml(receipt.period) + '</td>' +
        '<td>' + formatMoney(receipt.total) + '</td>' +
        '<td>' + (receipt.paid ? formatMoney(receipt.total) : '—') + '</td>' +
        '<td>' + (receipt.paid ? '0,00 ₽' : formatMoney(receipt.total)) + '</td>' +
        '<td><a href="/personal/receipt/?period=' + encodeURIComponent(receipt.period) + '">Квитанция</a></td>' +
        '</tr>';
    }).join('');

    const paymentsRows = payments.map(function (payment) {
      return '<tr>' +
        '<td>' + escapeHtml(formatDateTimeRu(payment.created_at)) + '</td>' +
        '<td>' + escapeHtml(payment.receipt_type) + '</td>' +
        '<td>' + formatMoney(payment.amount) + '</td>' +
        '</tr>';
    }).join('');

    setMiddle(
      '<h2 id="pagetitle">Оборотная ведомость</h2>' +
      '<div class="account-panel">' +
        '<table class="data-table request-list">' +
          '<thead><tr><th>Период</th><th>Начислено</th><th>Оплачено</th><th>Долг</th><th></th></tr></thead>' +
          '<tbody>' + (rows || '<tr><td colspan="5">Начислений пока нет.</td></tr>') + '</tbody>' +
          '<tfoot><tr><th>Итого</th><th>' + formatMoney(data.summary.accrued) + '</th>' +
            '<th>' + formatMoney(data.summary.paid) + '</th><th>' + formatMoney(data.summary.debt) + '</th><th></th></tr></tfoot>' +
        '</table>' +
      '</div>' +
      '<div class="account-panel">' +
        '<h3 class="alt">История платежей</h3>' +
        '<table class="data-table">' +
          '<thead><tr><th>Дата</th><th>Тип</th><th>Сумма</th></tr></thead>' +
          '<tbody>' + (paymentsRows || '<tr><td colspan="3">Платежей пока нет.</td></tr>') + '</tbody>' +
        '</table>' +
      '</div>'
    );
  }

  // receipt

  // открываю страницу квитанции
  async function renderReceiptPage() {
    const title = 'Квитанция на оплату коммунальных услуг';
    setMiddle('<h2 id="pagetitle">' + title + '</h2><p>Загрузка…</p>');

    let data;
    try {
      const response = await fetch('/api/receipts');
      data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
    } catch (error) {
      setMiddle('<h2 id="pagetitle">' + title + '</h2><p class="form-message error">' + escapeHtml(error.message) + '</p>');
      return;
    }

    const receipts = data.receipts || [];
    if (!receipts.length) {
      setMiddle('<h2 id="pagetitle">' + title + '</h2><p>Квитанций пока нет.</p>');
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('period');
    let receipt = receipts.find(function (item) { return item.period === requested; }) || receipts[0];
    let account = { user: state.user };
    try {
      const response = await fetch('/api/account');
      if (response.ok) account = (await response.json()) || account;
    } catch (e) {
      // Данные профиля не критичны — используем то, что уже загружено.
    }
    const user = account.user || state.user;
    const options = receipts.map(function (item) {
      return '<option value="' + escapeHtml(item.period) + '"' + (item.period === receipt.period ? ' selected' : '') + '>' +
        escapeHtml(item.period) + '</option>';
    }).join('');

    const itemsRows = receipt.items.map(function (item) {
      return '<tr><td>' + escapeHtml(item.name) + '</td><td style="text-align:right">' + formatMoney(item.amount) + '</td></tr>';
    }).join('');

    setMiddle(
      '<h2 id="pagetitle">' + title + '</h2>' +
      '<div class="receipt-print">' +
        '<div style="display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap">' +
          '<div><b>ООО «УК «ПОБЕДА»</b><br>614015, г. Пермь, ул. Пермская, д. 64, эт. 2, оф. 21<br>' +
            'ИНН 5905044596 · тел. 203 35 03</div>' +
          '<div style="text-align:right"><b>Квитанция за ' + escapeHtml(receipt.period) + '</b><br>' +
            'Л/с: ' + escapeHtml(receipt.account_number || (user && user.account_number) || '') + '</div>' +
        '</div>' +
        '<hr>' +
        '<p><b>ФИО:</b> ' + escapeHtml((user && user.full_name) || '') + '<br>' +
          '<b>Адрес:</b> ' + escapeHtml((user && user.address) || '') +
          ((user && user.premises) ? ', помещение ' + escapeHtml(user.premises) : '') + '</p>' +
        '<table class="receipt-table">' +
          '<thead><tr><th>Услуга</th><th style="text-align:right">Сумма</th></tr></thead>' +
          '<tbody>' + itemsRows + '</tbody>' +
          '<tfoot><tr class="total"><td>Итого</td><td style="text-align:right">' + formatMoney(receipt.total) + '</td></tr></tfoot>' +
        '</table>' +
        '<p>Статус: ' + (receipt.paid ? '<span class="status-badge status-done">Оплачена</span>' : '<span class="status-badge status-new">Не оплачена</span>') + '</p>' +
      '</div>' +
      '<div class="no-print" style="margin-top:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">' +
        '<label>Период: <select id="receipt-period">' + options + '</select></label>' +
        '<button type="button" class="btn btn-green" id="receipt-print-button">Печать</button>' +
        '<a class="btn btn-outline-green" href="/personal/circulating-sheet/">Оборотная ведомость</a>' +
      '</div>'
    );

    const select = $('#receipt-period');
    if (select) {
      // переключаю период квитанции
      select.addEventListener('change', function () {
        window.location.href = '/personal/receipt/?period=' + encodeURIComponent(select.value);
      });
    }
    const printButton = $('#receipt-print-button');
    if (printButton) printButton.addEventListener('click', function () { window.print(); });

    if (params.get('print') === 'Y') {
      setTimeout(function () { window.print(); }, 500);
    }
  }

  // meters

  // открываю страницу счётчиков
  async function renderMetersPage() {
    setMiddle('<h2 id="pagetitle">Данные счётчиков</h2><p>Загрузка…</p>');

    let data;
    try {
      const response = await fetch('/api/meters');
      data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
    } catch (error) {
      setMiddle('<h2 id="pagetitle">Данные счётчиков</h2><p class="form-message error">' + escapeHtml(error.message) + '</p>');
      return;
    }

    const meters = data.meters || [];
    const latest = {};
    meters.forEach(function (meter) {
      if (!latest[meter.type]) latest[meter.type] = meter;
    });

    const rows = Object.keys(METER_TYPES).map(function (type) {
      const meter = latest[type];
      return '<tr>' +
        '<td>' + escapeHtml(METER_TYPES[type]) + '</td>' +
        '<td>' + escapeHtml(meter ? meter.serial : '—') + '</td>' +
        '<td>' + (meter ? meter.previous_value : '—') + '</td>' +
        '<td>' + (meter ? meter.current_value : '—') + '</td>' +
        '<td>' + escapeHtml(meter ? meter.period : '—') + '</td>' +
        '</tr>';
    }).join('');

    const now = new Date();
    const period = pad(now.getMonth() + 1) + '.' + now.getFullYear();
    const typeOptions = Object.keys(METER_TYPES).map(function (type) {
      return '<option value="' + type + '">' + escapeHtml(METER_TYPES[type]) + '</option>';
    }).join('');

    setMiddle(
      '<h2 id="pagetitle">Данные счётчиков</h2>' +
      '<div class="account-panel">' +
        '<table class="data-table">' +
          '<thead><tr><th>Счётчик</th><th>Серийный номер</th><th>Предыдущее</th><th>Текущее</th><th>Период</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table>' +
      '</div>' +
      '<div class="account-panel">' +
        '<h3 class="alt">Передать показания</h3>' +
        '<form id="meters-form">' +
          '<div class="form-grid" style="grid-template-columns:1fr 1fr 1fr">' +
            '<div class="field"><label>Счётчик</label><select name="type">' + typeOptions + '</select></div>' +
            '<div class="field"><label>Показание</label><input type="number" name="current_value" step="0.01" min="0" required></div>' +
            '<div class="field"><label>Период</label><input type="text" name="period" value="' + escapeHtml(period) + '"></div>' +
          '</div>' +
          '<div class="form-message" data-error></div>' +
          '<button type="submit" class="btn btn-green">Сохранить показания</button>' +
        '</form>' +
      '</div>'
    );

    const form = $('#meters-form');
    if (!form) return;
    // сохраняю показания
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const errorBox = $('[data-error]', form);
      if (errorBox) errorBox.textContent = '';

      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        const response = await fetch('/api/meters', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formValues(form, ['type', 'current_value', 'period']))
        });
        const result = await response.json().catch(function () { return null; });
        if (!response.ok) {
          if (errorBox) errorBox.textContent = (result && result.error) || 'Ошибка запроса';
          return;
        }
        toast(result.message || 'Показания сохранены');
        renderMetersPage();
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  // payment

  // открываю страницу оплаты
  async function initPaymentPage() {
    const middle = getMiddleColumn();
    if (!middle) return;
    const summary = document.createElement('div');
    summary.className = 'account-panel';
    summary.id = 'payment-summary';
    summary.innerHTML = '<p>Загрузка данных о задолженности…</p>';
    const firstBox = $('.tszh-payment-select-box', middle);
    if (firstBox && firstBox.parentNode) firstBox.parentNode.insertBefore(summary, firstBox);
    else middle.insertBefore(summary, middle.firstChild);

    // обновляю сумму задолженности
    async function refreshSummary() {
      try {
        const response = await fetch('/api/account');
        const account = await response.json().catch(function () { return null; });
        if (!response.ok) {
          summary.innerHTML = '<p class="form-message error">' +
            escapeHtml((account && account.error) || 'Ошибка запроса') + '</p>';
          return;
        }
        summary.innerHTML = '<p><b>Текущая задолженность:</b> ' + formatMoney(account.stats.debt) +
          (account.stats.unpaid_count ? ' <span class="status-badge status-new">' + account.stats.unpaid_count + ' квит.</span>' : '') +
          '</p><p class="meta">Оплата на сайте является демонстрационной: платёж фиксируется в личном кабинете.</p>';
      } catch (error) {
        summary.innerHTML = '<p class="form-message error">' + escapeHtml(error.message) + '</p>';
      }
    }
    await refreshSummary();

    const form = $('#demo-payment-form');
    if (!form) return;
    // провожу оплату
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const select = $('#receipt_type');
      const match = select ? String(select.value).match(/ptype=([A-Z_]+)/) : null;
      const receiptType = match ? match[1] : 'MAIN';
      const resultBox = $('#payment-result');
      if (resultBox) resultBox.innerHTML = '<p>Проводим платёж…</p>';
      try {
        const response = await fetch('/api/payments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ receipt_type: receiptType })
        });
        const result = await response.json().catch(function () { return null; });
        if (!response.ok) {
          if (resultBox) {
            resultBox.innerHTML = '<p class="form-message error">' +
              escapeHtml((result && result.error) || 'Ошибка запроса') + '</p>';
          }
          return;
        }
        if (resultBox) {
          resultBox.innerHTML = '<p class="form-message success">Платёж на сумму ' +
            formatMoney(result.payment.amount) + ' успешно проведён. Оплачено квитанций: ' +
            result.paid_receipts + '.</p>';
        }
        toast('Платёж проведён');
        refreshSummary();
      } catch (error) {
        if (resultBox) resultBox.innerHTML = '<p class="form-message error">' + escapeHtml(error.message) + '</p>';
      }
    });
  }

  /* ------------------------------------------------------ subscriptions */

  // открываю страницу подписки
  async function renderSubscriptionsPage() {
    setMiddle('<h2 id="pagetitle">Управление подпиской</h2><p>Загрузка…</p>');

    let data;
    try {
      const response = await fetch('/api/subscriptions');
      data = await response.json().catch(function () { return null; });
      if (!response.ok) {
        throw new Error((data && data.error) || 'Ошибка запроса');
      }
    } catch (error) {
      setMiddle('<h2 id="pagetitle">Управление подпиской</h2><p class="form-message error">' + escapeHtml(error.message) + '</p>');
      return;
    }

    const subscriptions = data.subscriptions || { email: false, sms: false };
    setMiddle(
      '<h2 id="pagetitle">Управление подпиской</h2>' +
      '<div class="account-panel">' +
        '<p>Подписка на уведомления о начислениях и новостях управляющей компании.</p>' +
        '<ul class="subscription-list">' +
          '<li><label><input type="checkbox" data-channel="email"' + (subscriptions.email ? ' checked' : '') + '> ' +
            'E-mail-уведомления (' + escapeHtml((state.user && state.user.email) || '') + ')</label></li>' +
          '<li><label><input type="checkbox" data-channel="sms"' + (subscriptions.sms ? ' checked' : '') + '> ' +
            'SMS-уведомления (' + escapeHtml((state.user && state.user.phone) || '') + ')</label></li>' +
        '</ul>' +
        '<div class="form-message" data-message></div>' +
      '</div>'
    );
    $$('[data-channel]').forEach(function (checkbox) {
      // включаю или выключаю подписку
      checkbox.addEventListener('change', async function () {
        const message = $('[data-message]');
        if (message) message.textContent = '';
        try {
          const response = await fetch('/api/subscriptions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ channel: checkbox.getAttribute('data-channel'), enabled: checkbox.checked })
          });
          const result = await response.json().catch(function () { return null; });
          if (!response.ok) {
            checkbox.checked = !checkbox.checked;
            if (message) message.textContent = (result && result.error) || 'Ошибка запроса';
            return;
          }
          if (message) message.textContent = 'Настройки сохранены: ' + (result.enabled ? 'включено' : 'выключено');
        } catch (error) {
          checkbox.checked = !checkbox.checked;
          if (message) message.textContent = error.message;
        }
      });
    });
  }

  /* --------------------------------------------------------- personal init */

  // запускаю нужную страницу кабинета
  function initPersonalPage(path) {
    document.body.classList.add('personal-section');
    if (!state.user) {
      renderPersonalAuth();
      return;
    }
    if (path === '/personal/' || path === '/personal/index.html') {
      renderAccountPage();
    } else if (path.indexOf('/personal/circulating-sheet/') === 0) {
      renderCirculatingSheet();
    } else if (path.indexOf('/personal/receipt/') === 0) {
      renderReceiptPage();
    } else if (path.indexOf('/personal/meters/') === 0) {
      renderMetersPage();
    } else if (path.indexOf('/personal/payment/') === 0) {
      initPaymentPage();
    } else if (path.indexOf('/personal/subscription/') === 0) {
      renderSubscriptionsPage();
    } else if (path.indexOf('/personal/requests/') === 0) {
      renderMyRequestsPage();
    }
  }

  /* ------------------------------------------------------- admin panel */

  const DOCUMENT_CATEGORY_OPTIONS = [
    { value: 'documents', label: 'Документы' },
    { value: 'tariffs', label: 'Тарифы' },
    { value: 'regional_operator', label: 'Региональный оператор' },
    { value: 'major_overhaul', label: 'Капитальный ремонт' }
  ];

  // возвращаю подпись категории отчётности
  function documentCategoryLabel(value) {
    for (let i = 0; i < DOCUMENT_CATEGORY_OPTIONS.length; i += 1) {
      if (DOCUMENT_CATEGORY_OPTIONS[i].value === value) return DOCUMENT_CATEGORY_OPTIONS[i].label;
    }
    return value || 'Документы';
  }

  // собираю HTML списка категорий отчётности
  function documentCategoryOptionsHtml(selected) {
    return DOCUMENT_CATEGORY_OPTIONS.map(function (item) {
      return '<option value="' + escapeHtml(item.value) + '"' +
        (item.value === selected ? ' selected' : '') + '>' + escapeHtml(item.label) + '</option>';
    }).join('');
  }

  // обрезаю текст для карточки в админке
  function adminSnippet(html, maxLength) {
    const text = String(html || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&laquo;/gi, '«')
      .replace(/&raquo;/gi, '»')
      .replace(/&mdash;/gi, '—')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    const limit = maxLength || 160;
    return text.length > limit ? text.slice(0, limit) + '…' : text;
  }

  // делаю запрос к API админки и разбираю ответ
  async function adminApi(url, options) {
    const settings = options || {};
    const fetchOptions = { method: settings.method || 'GET', headers: {} };
    if (settings.body !== undefined) {
      fetchOptions.headers['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(settings.body);
    }
    const response = await fetch(url, fetchOptions);
    const data = await response.json().catch(function () { return null; });
    if (response.status === 401) {
      renderPersonalAuth();
      throw new Error('Требуется авторизация');
    }
    if (!response.ok) {
      throw new Error((data && data.error) || 'Ошибка запроса');
    }
    return data || {};
  }

  // показываю ошибку загрузки внутри блока
  function adminShowError(box, error) {
    if (!box) return;
    box.innerHTML = '<p class="form-message error">' + escapeHtml(error && error.message ? error.message : 'Ошибка запроса') + '</p>';
  }

  // открываю окно подтверждения действия
  function openConfirmModal(title, message, confirmLabel, onConfirm) {
    const modal = openModal(
      '<h2>' + escapeHtml(title) + '</h2>' +
      '<p>' + escapeHtml(message) + '</p>' +
      '<div class="form-message error" data-error></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-outline-green" data-cancel>Отмена</button>' +
        '<button type="button" class="btn btn-red" data-confirm>' + escapeHtml(confirmLabel || 'Подтвердить') + '</button>' +
      '</div>',
      { compact: true }
    );
    const cancel = $('[data-cancel]', modal.modal);
    const confirm = $('[data-confirm]', modal.modal);
    const errorBox = $('[data-error]', modal.modal);
    if (cancel) cancel.addEventListener('click', modal.close);
    if (confirm) {
      confirm.addEventListener('click', async function () {
        if (errorBox) errorBox.textContent = '';
        confirm.disabled = true;
        try {
          await onConfirm();
          modal.close();
        } catch (error) {
          if (errorBox) errorBox.textContent = error.message;
          confirm.disabled = false;
        }
      });
    }
  }

  // рисую карточку заявки для админ-панели
  function adminRequestCardHtml(request) {
    const owner = request.user_id
      ? ((request.user_full_name || 'Пользователь') +
          (request.user_login ? ' (' + request.user_login + ')' : ''))
      : 'Гость';
    const dateLine = request.desired_date
      ? '<p><b>Желаемая дата:</b> ' + escapeHtml(request.desired_date) +
        (request.time_from || request.time_to
          ? ', ' + escapeHtml(request.time_from || '') + '–' + escapeHtml(request.time_to || '')
          : '') + '</p>'
      : '';
    let buttons = '';
    for (const status in ADMIN_ACTIONS) {
      if (status === request.status) continue;
      buttons += '<button type="button" class="btn btn-outline-green btn-sm" data-admin-status="' + status +
        '" data-id="' + escapeHtml(request.id) + '">' + escapeHtml(ADMIN_ACTIONS[status]) + '</button> ';
    }
    return (
      '<div class="request-card admin-request-card">' +
        '<h3>Заявка ' + escapeHtml(request.number) + ' ' + statusBadge(request.status) + '</h3>' +
        '<div class="meta">От кого: ' + escapeHtml(owner) + ' · ' + escapeHtml(formatDateTimeRu(request.created_at)) + '</div>' +
        '<p><b>Адрес:</b> ' + escapeHtml(request.address) +
          (request.premises ? ', помещение ' + escapeHtml(request.premises) : '') + '</p>' +
        '<p><b>Лицевой счёт:</b> ' + escapeHtml(request.account_number) + '</p>' +
        '<p>' + escapeHtml(request.description) + '</p>' +
        '<div class="meta">Контакт: ' + escapeHtml(request.contact_person || '—') + ' · ' +
          escapeHtml(request.phone || '—') + ' · ' + escapeHtml(request.email || '—') + '</div>' +
        dateLine +
        '<div class="admin-actions">' + buttons + '</div>' +
      '</div>'
    );
  }

  // показываю панель администратора
  async function renderAdminPage() {
    document.body.classList.add('personal-section');
    if (!state.user) {
      renderPersonalAuth();
      return;
    }
    if (state.user.role !== 'admin') {
      setMiddle(
        '<h2 id="pagetitle">Панель администратора</h2>' +
        '<p class="form-message error">Доступ только для администратора.</p>' +
        '<p><a class="btn btn-green" href="/personal/">В личный кабинет</a></p>'
      );
      return;
    }

    const tabs = [
      { id: 'requests', label: 'Заявки' },
      { id: 'feedback', label: 'Обращения' },
      { id: 'news', label: 'Новости' },
      { id: 'documents', label: 'Отчётность' },
      { id: 'houses', label: 'Дома' },
      { id: 'users', label: 'Пользователи' }
    ];

    setMiddle(
      '<h2 id="pagetitle">Панель администратора</h2>' +
      '<div class="admin-tabs" role="tablist">' +
        tabs.map(function (tab, index) {
          return '<button type="button" role="tab" class="admin-tab' + (index === 0 ? ' is-active' : '') +
            '" data-admin-tab="' + tab.id + '">' + escapeHtml(tab.label) + '</button>';
        }).join('') +
      '</div>' +

      '<section class="admin-section" data-admin-section="requests">' +
        '<div class="admin-toolbar">' +
          '<label for="admin-status-filter">Статус заявок:</label>' +
          '<select id="admin-status-filter" class="input">' +
            '<option value="">Все заявки</option>' +
            '<option value="new">Новые</option>' +
            '<option value="in_progress">В работе</option>' +
            '<option value="done">Выполнены</option>' +
            '<option value="cancelled">Отменены</option>' +
          '</select>' +
        '</div>' +
        '<div data-admin-requests><p>Загрузка…</p></div>' +
      '</section>' +

      '<section class="admin-section" data-admin-section="feedback" hidden>' +
        '<div class="admin-toolbar"><h3 class="admin-section-title">Обращения жильцов</h3></div>' +
        '<div data-admin-feedback><p>Загрузка…</p></div>' +
      '</section>' +

      '<section class="admin-section" data-admin-section="news" hidden>' +
        '<div class="admin-toolbar">' +
          '<button type="button" class="btn btn-green" data-admin-news-add>Добавить новость</button>' +
          '<span class="admin-hint">Редактор принимает HTML, предпросмотр обновляется сразу.</span>' +
        '</div>' +
        '<div data-admin-news-list><p>Загрузка…</p></div>' +
      '</section>' +

      '<section class="admin-section" data-admin-section="documents" hidden>' +
        '<div class="admin-toolbar">' +
          '<button type="button" class="btn btn-green" data-admin-doc-add>Добавить документ</button>' +
          '<label for="admin-doc-category-filter">Категория:</label>' +
          '<select id="admin-doc-category-filter" class="input" data-admin-doc-filter>' +
            '<option value="">Все категории</option>' +
            documentCategoryOptionsHtml('') +
          '</select>' +
        '</div>' +
        '<div data-admin-docs-list><p>Загрузка…</p></div>' +
      '</section>' +

      '<section class="admin-section" data-admin-section="houses" hidden>' +
        '<div class="admin-toolbar">' +
          '<button type="button" class="btn btn-green" data-admin-house-add>Добавить дом</button>' +
          '<span class="admin-hint">У дома можно указать фотографию, характеристики и список документов.</span>' +
        '</div>' +
        '<div data-admin-houses-list><p>Загрузка…</p></div>' +
      '</section>' +

      '<section class="admin-section" data-admin-section="users" hidden>' +
        '<div class="admin-toolbar">' +
          '<span class="admin-hint">Учётные записи жильцов: редактирование, блокировка и удаление.</span>' +
        '</div>' +
        '<div data-admin-users-list><p>Загрузка…</p></div>' +
      '</section>'
    );

    const middle = getMiddleColumn();
    if (!middle) return;
    const sectionEls = $$('[data-admin-section]', middle);
    const tabsEls = $$('[data-admin-tab]', middle);
    const list = $('[data-admin-requests]', middle);
    const filter = $('#admin-status-filter', middle);
    const feedbackBox = $('[data-admin-feedback]', middle);
    const newsSection = $('[data-admin-section="news"]', middle);
    const newsList = $('[data-admin-news-list]', middle);
    const docsSection = $('[data-admin-section="documents"]', middle);
    const docsList = $('[data-admin-docs-list]', middle);
    const docFilter = $('[data-admin-doc-filter]', middle);
    const housesSection = $('[data-admin-section="houses"]', middle);
    const housesList = $('[data-admin-houses-list]', middle);
    const usersSection = $('[data-admin-section="users"]', middle);
    const usersList = $('[data-admin-users-list]', middle);

    const loadedTabs = {};
    let adminNews = [];
    let adminDocuments = [];
    let adminHouses = [];
    let adminUsers = [];

    const loaders = {
      requests: loadAdminRequests,
      feedback: loadAdminFeedback,
      news: loadAdminNews,
      documents: loadAdminDocuments,
      houses: loadAdminHouses,
      users: loadAdminUsers
    };

    // переключаю вкладку админки
    async function activateTab(tabId) {
      tabsEls.forEach(function (tab) {
        tab.classList.toggle('is-active', tab.getAttribute('data-admin-tab') === tabId);
      });
      sectionEls.forEach(function (section) {
        section.hidden = section.getAttribute('data-admin-section') !== tabId;
      });
      if (!loadedTabs[tabId] && loaders[tabId]) {
        loadedTabs[tabId] = true;
        await loaders[tabId]();
      } else if (loaders[tabId] && loadedTabs[tabId]) {
        loadedTabs[tabId] = true;
        if (tabId !== 'requests' && tabId !== 'documents') await loaders[tabId]();
      }
    }

    // загружаю список заявок с учётом фильтра
    async function loadAdminRequests() {
      if (!list) return;
      list.innerHTML = '<p>Загрузка…</p>';
      try {
        const url = '/api/admin/requests' + (filter && filter.value ? '?status=' + encodeURIComponent(filter.value) : '');
        const data = await adminApi(url);
        const requests = data.requests || [];
        list.innerHTML = requests.length
          ? requests.map(adminRequestCardHtml).join('')
          : '<p>Заявок нет.</p>';
      } catch (error) {
        adminShowError(list, error);
      }
    }

    // загружаю обращения из формы обратной связи
    async function loadAdminFeedback() {
      if (!feedbackBox) return;
      try {
        const data = await adminApi('/api/admin/feedback');
        const feedback = data.feedback || [];
        feedbackBox.innerHTML = feedback.length
          ? feedback.map(function (item) {
              return '<div class="account-panel admin-feedback-card">' +
                '<p class="meta">' + escapeHtml(formatDateTimeRu(item.created_at)) + ' · ' +
                  escapeHtml(item.name) + ' · ' + escapeHtml(item.email) + '</p>' +
                '<p>' + escapeHtml(item.message) + '</p>' +
              '</div>';
            }).join('')
          : '<p>Обращений нет.</p>';
      } catch (error) {
        adminShowError(feedbackBox, error);
      }
    }

    /* ---------------------------------------------------- новости */

    // показываю карточки новостей в админке
    function renderAdminNews() {
      if (!newsList) return;
      if (!adminNews.length) {
        newsList.innerHTML = '<p>Новостей пока нет.</p>';
        return;
      }
      newsList.innerHTML = adminNews.map(function (item) {
        const dateLine = item.news_date ? escapeHtml(formatShortDate(item.news_date)) : 'Без даты';
        const excerpt = item.excerpt ? adminSnippet(item.excerpt, 180) : adminSnippet(item.content, 180);
        return '<div class="admin-card" data-news-card="' + escapeHtml(item.id) + '">' +
          '<div class="admin-card-main">' +
            '<h3>' + escapeHtml(item.title) + '</h3>' +
            '<p class="meta">' + dateLine + ' · ' +
              (item.is_published ? '<span class="status-badge status-done">Опубликовано</span>' : '<span class="status-badge status-new">Черновик</span>') +
            '</p>' +
            (excerpt ? '<p class="admin-snippet">' + escapeHtml(excerpt) + '</p>' : '') +
          '</div>' +
          '<div class="admin-card-actions">' +
            '<button type="button" class="btn btn-outline-green btn-sm" data-news-edit="' + escapeHtml(item.id) + '">Редактировать</button>' +
            '<button type="button" class="btn btn-red btn-sm" data-news-delete="' + escapeHtml(item.id) + '">Удалить</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // загружаю новости для админки
    async function loadAdminNews() {
      if (!newsList) return;
      newsList.innerHTML = '<p>Загрузка…</p>';
      try {
        const data = await adminApi('/api/admin/news');
        adminNews = data.news || [];
        renderAdminNews();
      } catch (error) {
        adminShowError(newsList, error);
      }
    }

    // открываю форму создания или редактирования новости
    function openNewsModal(item) {
      const editing = !!item;
      const data = item || {
        title: '', news_date: '', excerpt: '', content: '', is_published: true
      };
      const modal = openModal(
        '<h2>' + (editing ? 'Редактирование новости' : 'Новая новость') + '</h2>' +
        '<form id="admin-news-form">' +
          '<div class="form-grid">' +
            '<div class="field wide"><label>Заголовок <span class="required">*</span></label>' +
              '<input type="text" name="title" maxlength="500" required value="' + escapeHtml(data.title || '') + '"></div>' +
            '<div class="field"><label>Дата публикации</label>' +
              '<input type="date" name="news_date" value="' + escapeHtml(data.news_date || '') + '"></div>' +
            '<div class="field full"><label>Краткий анонс</label>' +
              '<textarea name="excerpt" rows="2">' + escapeHtml(data.excerpt || '') + '</textarea></div>' +
            '<div class="field full"><label>Текст новости (HTML) <span class="required">*</span></label>' +
              '<textarea name="content" class="admin-html-editor" rows="12" required>' + escapeHtml(data.content || '') + '</textarea></div>' +
            '<div class="field full"><label>Предпросмотр</label>' +
              '<div class="admin-html-preview" data-news-preview></div></div>' +
            '<div class="field full"><label class="admin-checkbox-label">' +
              '<input type="checkbox" name="is_published"' + (data.is_published !== false ? ' checked' : '') + '> Опубликовано' +
            '</label></div>' +
          '</div>' +
          '<div class="form-message error" data-error></div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-outline-green" data-cancel>Отмена</button>' +
            '<button type="submit" class="btn btn-green">' + (editing ? 'Сохранить' : 'Создать') + '</button>' +
          '</div>' +
        '</form>'
      );
      const form = $('#admin-news-form', modal.modal);
      const preview = $('[data-news-preview]', form);
      const errorBox = $('[data-error]', form);
      const contentField = form.elements.content;

      // обновляю предпросмотр HTML новости
      function updatePreview() {
        if (!preview) return;
        const titleValue = val(form, 'title');
        const dateValue = val(form, 'news_date');
        const contentValue = contentField ? contentField.value : '';
        const dateParts = dateValue ? dateValue.split('-') : [];
        const dateRu = dateParts.length === 3 ? dateParts[2] + '.' + dateParts[1] + '.' + dateParts[0] : '';
        preview.innerHTML =
          (titleValue ? '<h3 class="admin-preview-title">' + escapeHtml(titleValue) + '</h3>' : '') +
          '<div class="news-detail">' +
            (dateRu ? '<div class="news-date-time">' + escapeHtml(dateRu) + '</div>' : '') +
            (contentValue || '<p>Текст новости появится здесь.</p>') +
          '</div>';
      }

      if (contentField) contentField.addEventListener('input', updatePreview);
      const titleField = form.elements.title;
      if (titleField) titleField.addEventListener('input', updatePreview);
      const dateField = form.elements.news_date;
      if (dateField) dateField.addEventListener('input', updatePreview);
      updatePreview();

      const cancel = $('[data-cancel]', form);
      if (cancel) cancel.addEventListener('click', modal.close);
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (errorBox) errorBox.textContent = '';
        const submit = $('button[type="submit"]', form);
        if (submit) submit.disabled = true;
        try {
          const payload = {
            title: val(form, 'title'),
            news_date: val(form, 'news_date'),
            excerpt: form.elements.excerpt ? form.elements.excerpt.value : '',
            content: contentField ? contentField.value : '',
            is_published: isChecked(form, 'is_published')
          };
          await adminApi('/api/admin/news' + (editing ? '/' + encodeURIComponent(item.id) : ''), {
            method: editing ? 'PATCH' : 'POST',
            body: payload
          });
          modal.close();
          toast(editing ? 'Новость сохранена' : 'Новость создана');
          await loadAdminNews();
        } catch (error) {
          if (errorBox) errorBox.textContent = error.message;
          if (submit) submit.disabled = false;
        }
      });
    }

    if (newsSection) {
      newsSection.addEventListener('click', async function (event) {
        const add = event.target.closest('[data-admin-news-add]');
        if (add) {
          openNewsModal(null);
          return;
        }
        const edit = event.target.closest('[data-news-edit]');
        if (edit) {
          const id = String(edit.getAttribute('data-news-edit'));
          const item = adminNews.find(function (row) { return String(row.id) === id; });
          if (item) openNewsModal(item);
          return;
        }
        const remove = event.target.closest('[data-news-delete]');
        if (remove) {
          const id = String(remove.getAttribute('data-news-delete'));
          const item = adminNews.find(function (row) { return String(row.id) === id; });
          openConfirmModal(
            'Удалить новость?',
            'Новость «' + (item ? item.title : id) + '» будет удалена без возможности восстановления.',
            'Удалить',
            async function () {
              await adminApi('/api/admin/news/' + encodeURIComponent(id), { method: 'DELETE' });
              toast('Новость удалена');
              await loadAdminNews();
            }
          );
        }
      });
    }

    /* -------------------------------------------------- отчётность */

    // показываю карточки документов в админке
    function renderAdminDocuments() {
      if (!docsList) return;
      const selectedCategory = docFilter ? docFilter.value : '';
      const items = selectedCategory
        ? adminDocuments.filter(function (row) { return row.category === selectedCategory; })
        : adminDocuments;
      if (!items.length) {
        docsList.innerHTML = '<p>Документов пока нет.</p>';
        return;
      }
      docsList.innerHTML = items.map(function (item) {
        const url = item.url || '';
        return '<div class="admin-card" data-doc-card="' + escapeHtml(item.id) + '">' +
          '<div class="admin-card-main">' +
            '<h3>' +
              (url
                ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + escapeHtml(item.title) + '</a>'
                : escapeHtml(item.title)) +
            '</h3>' +
            '<p class="meta">' + escapeHtml(formatShortDate(item.doc_date)) + ' · ' +
              '<span class="admin-badge">' + escapeHtml(documentCategoryLabel(item.category)) + '</span> · ' +
              (item.is_published ? '<span class="status-badge status-done">Опубликован</span>' : '<span class="status-badge status-new">Черновик</span>') +
            '</p>' +
            (item.description ? '<p class="admin-snippet">' + escapeHtml(adminSnippet(item.description, 180)) + '</p>' : '') +
          '</div>' +
          '<div class="admin-card-actions">' +
            '<button type="button" class="btn btn-outline-green btn-sm" data-doc-edit="' + escapeHtml(item.id) + '">Редактировать</button>' +
            '<button type="button" class="btn btn-red btn-sm" data-doc-delete="' + escapeHtml(item.id) + '">Удалить</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // загружаю документы для админки
    async function loadAdminDocuments() {
      if (!docsList) return;
      docsList.innerHTML = '<p>Загрузка…</p>';
      try {
        const data = await adminApi('/api/admin/documents');
        adminDocuments = data.documents || [];
        renderAdminDocuments();
      } catch (error) {
        adminShowError(docsList, error);
      }
    }

    // открываю форму создания или редактирования документа
    function openDocumentModal(item) {
      const editing = !!item;
      const data = item || {
        category: 'documents', title: '', doc_date: '', file_url: '', description: '', is_published: true
      };
      const modal = openModal(
        '<h2>' + (editing ? 'Редактирование документа' : 'Новый документ') + '</h2>' +
        '<form id="admin-doc-form">' +
          '<div class="form-grid">' +
            '<div class="field"><label>Категория <span class="required">*</span></label>' +
              '<select name="category" required>' + documentCategoryOptionsHtml(data.category || 'documents') + '</select></div>' +
            '<div class="field wide"><label>Название <span class="required">*</span></label>' +
              '<input type="text" name="title" maxlength="500" required value="' + escapeHtml(data.title || '') + '"></div>' +
            '<div class="field"><label>Дата документа <span class="required">*</span></label>' +
              '<input type="date" name="doc_date" required value="' + escapeHtml(data.doc_date || '') + '"></div>' +
            '<div class="field wide"><label>Ссылка на файл</label>' +
              '<input type="text" name="file_url" maxlength="1000" placeholder="/pdfs/..." value="' + escapeHtml(data.file_url || '') + '"></div>' +
            '<div class="field full"><label>Описание</label>' +
              '<textarea name="description" rows="4">' + escapeHtml(data.description || '') + '</textarea></div>' +
            '<div class="field full"><label class="admin-checkbox-label">' +
              '<input type="checkbox" name="is_published"' + (data.is_published !== false ? ' checked' : '') + '> Опубликован' +
            '</label></div>' +
          '</div>' +
          '<div class="form-message error" data-error></div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-outline-green" data-cancel>Отмена</button>' +
            '<button type="submit" class="btn btn-green">' + (editing ? 'Сохранить' : 'Создать') + '</button>' +
          '</div>' +
        '</form>'
      );
      const form = $('#admin-doc-form', modal.modal);
      const errorBox = $('[data-error]', form);
      const cancel = $('[data-cancel]', form);
      if (cancel) cancel.addEventListener('click', modal.close);
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (errorBox) errorBox.textContent = '';
        const submit = $('button[type="submit"]', form);
        if (submit) submit.disabled = true;
        try {
          const payload = {
            category: val(form, 'category'),
            title: val(form, 'title'),
            doc_date: val(form, 'doc_date'),
            file_url: val(form, 'file_url'),
            description: form.elements.description ? form.elements.description.value : '',
            is_published: isChecked(form, 'is_published')
          };
          await adminApi('/api/admin/documents' + (editing ? '/' + encodeURIComponent(item.id) : ''), {
            method: editing ? 'PATCH' : 'POST',
            body: payload
          });
          modal.close();
          toast(editing ? 'Документ сохранён' : 'Документ создан');
          await loadAdminDocuments();
        } catch (error) {
          if (errorBox) errorBox.textContent = error.message;
          if (submit) submit.disabled = false;
        }
      });
    }

    if (docsSection) {
      docsSection.addEventListener('click', async function (event) {
        const add = event.target.closest('[data-admin-doc-add]');
        if (add) {
          openDocumentModal(null);
          return;
        }
        const edit = event.target.closest('[data-doc-edit]');
        if (edit) {
          const id = String(edit.getAttribute('data-doc-edit'));
          const item = adminDocuments.find(function (row) { return String(row.id) === id; });
          if (item) openDocumentModal(item);
          return;
        }
        const remove = event.target.closest('[data-doc-delete]');
        if (remove) {
          const id = String(remove.getAttribute('data-doc-delete'));
          const item = adminDocuments.find(function (row) { return String(row.id) === id; });
          openConfirmModal(
            'Удалить документ?',
            'Документ «' + (item ? item.title : id) + '» будет удалён без возможности восстановления.',
            'Удалить',
            async function () {
              await adminApi('/api/admin/documents/' + encodeURIComponent(id), { method: 'DELETE' });
              toast('Документ удалён');
              await loadAdminDocuments();
            }
          );
        }
      });
    }
    if (docFilter) docFilter.addEventListener('change', renderAdminDocuments);

    /* ------------------------------------------------------- дома */

    // показываю карточки домов в админке
    function renderAdminHouses() {
      if (!housesList) return;
      if (!adminHouses.length) {
        housesList.innerHTML = '<p>Домов пока нет.</p>';
        return;
      }
      housesList.innerHTML = adminHouses.map(function (item) {
        const docs = item.documents || [];
        return '<div class="admin-card admin-house-card" data-house-card="' + escapeHtml(item.id) + '">' +
          (item.image_url
            ? '<img class="admin-house-thumb" src="' + escapeHtml(item.image_url) + '" alt="' + escapeHtml(item.address || '') + '">'
            : '<div class="admin-house-thumb admin-house-thumb-empty">Нет фото</div>') +
          '<div class="admin-card-main">' +
            '<h3><a href="/houses/' + encodeURIComponent(item.slug) + '/" target="_blank" rel="noopener">' +
              escapeHtml(item.title || ('МКД ' + (item.address || ''))) + '</a></h3>' +
            '<p class="meta">' + escapeHtml(item.address || '') + ' · URL: /houses/' +
              escapeHtml(item.slug) + '/ · Порядок: ' + escapeHtml(item.sort_order) + '</p>' +
            '<p class="meta">' +
              (item.year_built ? 'Год: ' + escapeHtml(item.year_built) + ' · ' : '') +
              (item.floors ? 'Этажей: ' + escapeHtml(item.floors) + ' · ' : '') +
              (item.total_area ? 'Площадь: ' + escapeHtml(item.total_area) + ' м² · ' : '') +
              'Документов: ' + docs.length + ' · ' +
              (item.is_published ? '<span class="status-badge status-done">Опубликован</span>' : '<span class="status-badge status-new">Черновик</span>') +
            '</p>' +
          '</div>' +
          '<div class="admin-card-actions">' +
            '<button type="button" class="btn btn-outline-green btn-sm" data-house-edit="' + escapeHtml(item.id) + '">Редактировать</button>' +
            '<button type="button" class="btn btn-red btn-sm" data-house-delete="' + escapeHtml(item.id) + '">Удалить</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // загружаю дома для админки
    async function loadAdminHouses() {
      if (!housesList) return;
      housesList.innerHTML = '<p>Загрузка…</p>';
      try {
        const data = await adminApi('/api/admin/houses');
        adminHouses = data.houses || [];
        renderAdminHouses();
      } catch (error) {
        adminShowError(housesList, error);
      }
    }

    // собираю HTML строки документа дома
    function houseDocRowHtml(doc) {
      const data = doc || { title: '', file_url: '' };
      return '<div class="admin-doc-row" data-house-doc>' +
        '<div class="field"><label>Название документа</label>' +
          '<input type="text" data-house-doc-title maxlength="500" value="' + escapeHtml(data.title || '') + '"></div>' +
        '<div class="field"><label>Ссылка на файл</label>' +
          '<input type="text" data-house-doc-url maxlength="1000" placeholder="/pdfs/..." value="' + escapeHtml(data.file_url || '') + '"></div>' +
        '<button type="button" class="btn btn-red btn-sm" data-remove-house-doc>Удалить</button>' +
      '</div>';
    }

    // открываю форму создания или редактирования дома
    function openHouseModal(item) {
      const editing = !!item;
      const data = item || {
        slug: '', address: '', title: '', image_url: '', year_built: '', floors: '',
        total_area: '', cadastral_number: '', sort_order: 0, is_published: true, documents: []
      };
      const docs = data.documents || [];
      const modal = openModal(
        '<h2>' + (editing ? 'Редактирование дома' : 'Новый дом') + '</h2>' +
        '<form id="admin-house-form">' +
          '<div class="form-grid">' +
            '<div class="field wide"><label>Адрес <span class="required">*</span></label>' +
              '<input type="text" name="address" maxlength="255" required value="' + escapeHtml(data.address || '') + '"></div>' +
            '<div class="field"><label>URL-идентификатор</label>' +
              '<input type="text" name="slug" maxlength="120" pattern="[A-Za-z0-9_-]*" placeholder="например, Permskaya-46" value="' + escapeHtml(data.slug || '') + '"></div>' +
            '<div class="field wide"><label>Заголовок страницы</label>' +
              '<input type="text" name="title" maxlength="255" placeholder="МКД г. Пермь, ул. ..." value="' + escapeHtml(data.title || '') + '"></div>' +
            '<div class="field"><label>Ссылка на фото</label>' +
              '<input type="text" name="image_url" maxlength="500" placeholder="/images/..." value="' + escapeHtml(data.image_url || '') + '"></div>' +
            '<div class="field"><label>Год постройки</label>' +
              '<input type="text" name="year_built" maxlength="20" value="' + escapeHtml(data.year_built || '') + '"></div>' +
            '<div class="field"><label>Количество этажей</label>' +
              '<input type="text" name="floors" maxlength="20" value="' + escapeHtml(data.floors || '') + '"></div>' +
            '<div class="field"><label>Общая площадь, м²</label>' +
              '<input type="text" name="total_area" maxlength="40" value="' + escapeHtml(data.total_area || '') + '"></div>' +
            '<div class="field"><label>Кадастровый номер</label>' +
              '<input type="text" name="cadastral_number" maxlength="80" value="' + escapeHtml(data.cadastral_number || '') + '"></div>' +
            '<div class="field"><label>Порядок сортировки</label>' +
              '<input type="number" name="sort_order" value="' + escapeHtml(data.sort_order != null ? data.sort_order : 0) + '"></div>' +
            '<div class="field full"><label class="admin-checkbox-label">' +
              '<input type="checkbox" name="is_published"' + (data.is_published !== false ? ' checked' : '') + '> Опубликован' +
            '</label></div>' +
            '<div class="field full">' +
              '<div class="admin-docs-head"><label>Документы дома</label>' +
                '<button type="button" class="btn btn-outline-green btn-sm" data-add-house-doc>Добавить документ</button></div>' +
              '<div class="admin-docs-list" data-house-docs>' +
                (docs.length ? docs.map(houseDocRowHtml).join('') : houseDocRowHtml(null)) +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="form-message error" data-error></div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-outline-green" data-cancel>Отмена</button>' +
            '<button type="submit" class="btn btn-green">' + (editing ? 'Сохранить' : 'Создать') + '</button>' +
          '</div>' +
        '</form>'
      );
      const form = $('#admin-house-form', modal.modal);
      const errorBox = $('[data-error]', form);
      const docsContainer = $('[data-house-docs]', form);
      const cancel = $('[data-cancel]', form);
      const addDoc = $('[data-add-house-doc]', form);
      if (cancel) cancel.addEventListener('click', modal.close);
      if (addDoc && docsContainer) {
        addDoc.addEventListener('click', function () {
          docsContainer.insertAdjacentHTML('beforeend', houseDocRowHtml(null));
        });
      }
      if (docsContainer) {
        docsContainer.addEventListener('click', function (event) {
          const remove = event.target.closest('[data-remove-house-doc]');
          if (!remove) return;
          const row = remove.closest('[data-house-doc]');
          if (row) row.remove();
        });
      }
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (errorBox) errorBox.textContent = '';
        const submit = $('button[type="submit"]', form);
        if (submit) submit.disabled = true;
        try {
          const documents = $$('[data-house-doc]', form).map(function (row) {
            const titleField = $('[data-house-doc-title]', row);
            const urlField = $('[data-house-doc-url]', row);
            return {
              title: titleField ? titleField.value.trim() : '',
              file_url: urlField ? urlField.value.trim() : ''
            };
          }).filter(function (doc) {
            return doc.title || doc.file_url;
          });
          const payload = {
            slug: val(form, 'slug'),
            address: val(form, 'address'),
            title: val(form, 'title'),
            image_url: val(form, 'image_url'),
            year_built: val(form, 'year_built'),
            floors: val(form, 'floors'),
            total_area: val(form, 'total_area'),
            cadastral_number: val(form, 'cadastral_number'),
            sort_order: val(form, 'sort_order'),
            is_published: isChecked(form, 'is_published'),
            documents: documents
          };
          await adminApi('/api/admin/houses' + (editing ? '/' + encodeURIComponent(item.id) : ''), {
            method: editing ? 'PATCH' : 'POST',
            body: payload
          });
          modal.close();
          toast(editing ? 'Дом сохранён' : 'Дом создан');
          await loadAdminHouses();
        } catch (error) {
          if (errorBox) errorBox.textContent = error.message;
          if (submit) submit.disabled = false;
        }
      });
    }

    if (housesSection) {
      housesSection.addEventListener('click', async function (event) {
        const add = event.target.closest('[data-admin-house-add]');
        if (add) {
          openHouseModal(null);
          return;
        }
        const edit = event.target.closest('[data-house-edit]');
        if (edit) {
          const id = String(edit.getAttribute('data-house-edit'));
          const item = adminHouses.find(function (row) { return String(row.id) === id; });
          if (item) openHouseModal(item);
          return;
        }
        const remove = event.target.closest('[data-house-delete]');
        if (remove) {
          const id = String(remove.getAttribute('data-house-delete'));
          const item = adminHouses.find(function (row) { return String(row.id) === id; });
          openConfirmModal(
            'Удалить дом?',
            'Дом «' + (item ? (item.title || item.address) : id) + '» и его документы будут удалены без возможности восстановления.',
            'Удалить',
            async function () {
              await adminApi('/api/admin/houses/' + encodeURIComponent(id), { method: 'DELETE' });
              toast('Дом удалён');
              await loadAdminHouses();
            }
          );
        }
      });
    }

    /* ----------------------------------------------- пользователи */

    // показываю карточки пользователей в админке
    function renderAdminUsers() {
      if (!usersList) return;
      if (!adminUsers.length) {
        usersList.innerHTML = '<p>Пользователей нет.</p>';
        return;
      }
      usersList.innerHTML = adminUsers.map(function (item) {
        const isSelf = state.user && Number(state.user.id) === Number(item.id);
        const active = !!item.is_active;
        return '<div class="admin-card" data-user-card="' + escapeHtml(item.id) + '">' +
          '<div class="admin-card-main">' +
            '<h3>' + escapeHtml(item.login) +
              (isSelf ? ' <span class="admin-badge">это вы</span>' : '') +
              ' <span class="admin-badge">' + escapeHtml(item.role === 'admin' ? 'Администратор' : 'Пользователь') + '</span> ' +
              (active ? '<span class="status-badge status-done">Активен</span>' : '<span class="status-badge status-cancelled">Заблокирован</span>') +
            '</h3>' +
            '<p class="meta">' + escapeHtml(item.email || '') +
              (item.full_name ? ' · ' + escapeHtml(item.full_name) : '') +
              (item.phone ? ' · ' + escapeHtml(item.phone) : '') + '</p>' +
            '<p class="meta">' +
              (item.address ? escapeHtml(item.address) : 'Адрес не указан') +
              (item.account_number ? ' · Лицевой счёт: ' + escapeHtml(item.account_number) : '') +
              (item.created_at ? ' · Создан: ' + escapeHtml(formatShortDate(item.created_at)) : '') +
            '</p>' +
          '</div>' +
          '<div class="admin-card-actions">' +
            '<button type="button" class="btn btn-outline-green btn-sm" data-user-edit="' + escapeHtml(item.id) + '">Редактировать</button>' +
            '<button type="button" class="btn btn-dark btn-sm" data-user-toggle="' + escapeHtml(item.id) + '" data-user-active="' + (active ? '1' : '0') + '">' +
              (active ? 'Заблокировать' : 'Активировать') + '</button>' +
            '<button type="button" class="btn btn-red btn-sm" data-user-delete="' + escapeHtml(item.id) + '">Удалить</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    // загружаю пользователей для админки
    async function loadAdminUsers() {
      if (!usersList) return;
      usersList.innerHTML = '<p>Загрузка…</p>';
      try {
        const data = await adminApi('/api/admin/users');
        adminUsers = data.users || [];
        renderAdminUsers();
      } catch (error) {
        adminShowError(usersList, error);
      }
    }

    // открываю форму редактирования пользователя
    function openUserModal(item) {
      const modal = openModal(
        '<h2>Редактирование пользователя</h2>' +
        '<form id="admin-user-form">' +
          '<div class="form-grid">' +
            '<div class="field"><label>Логин <span class="required">*</span></label>' +
              '<input type="text" name="login" maxlength="64" required value="' + escapeHtml(item.login || '') + '"></div>' +
            '<div class="field"><label>E-mail <span class="required">*</span></label>' +
              '<input type="email" name="email" maxlength="190" required value="' + escapeHtml(item.email || '') + '"></div>' +
            '<div class="field"><label>Роль</label>' +
              '<select name="role">' +
                '<option value="user"' + (item.role === 'admin' ? '' : ' selected') + '>Пользователь</option>' +
                '<option value="admin"' + (item.role === 'admin' ? ' selected' : '') + '>Администратор</option>' +
              '</select></div>' +
            '<div class="field wide"><label>ФИО</label>' +
              '<input type="text" name="full_name" maxlength="190" value="' + escapeHtml(item.full_name || '') + '"></div>' +
            '<div class="field"><label>Телефон</label>' +
              '<input type="text" name="phone" maxlength="40" value="' + escapeHtml(item.phone || '') + '"></div>' +
            '<div class="field wide"><label>Адрес</label>' +
              '<input type="text" name="address" maxlength="255" value="' + escapeHtml(item.address || '') + '"></div>' +
            '<div class="field"><label>Помещение</label>' +
              '<input type="text" name="premises" maxlength="40" value="' + escapeHtml(item.premises || '') + '"></div>' +
            '<div class="field"><label>Лицевой счёт</label>' +
              '<input type="text" name="account_number" maxlength="64" value="' + escapeHtml(item.account_number || '') + '"></div>' +
            '<div class="field full"><label>Новый пароль</label>' +
              '<input type="password" name="password" minlength="6" maxlength="72" autocomplete="new-password" placeholder="Оставьте пустым, чтобы не менять пароль"></div>' +
          '</div>' +
          '<p class="admin-hint">Для блокировки или активации используйте отдельную кнопку в списке пользователей.</p>' +
          '<div class="form-message error" data-error></div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-outline-green" data-cancel>Отмена</button>' +
            '<button type="submit" class="btn btn-green">Сохранить</button>' +
          '</div>' +
        '</form>'
      );
      const form = $('#admin-user-form', modal.modal);
      const errorBox = $('[data-error]', form);
      const cancel = $('[data-cancel]', form);
      if (cancel) cancel.addEventListener('click', modal.close);
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (errorBox) errorBox.textContent = '';
        const submit = $('button[type="submit"]', form);
        if (submit) submit.disabled = true;
        try {
          const payload = {
            login: val(form, 'login'),
            email: val(form, 'email'),
            role: val(form, 'role'),
            full_name: val(form, 'full_name'),
            phone: val(form, 'phone'),
            address: val(form, 'address'),
            premises: val(form, 'premises'),
            account_number: val(form, 'account_number')
          };
          const password = val(form, 'password');
          if (password) payload.password = password;
          await adminApi('/api/admin/users/' + encodeURIComponent(item.id), {
            method: 'PATCH',
            body: payload
          });
          modal.close();
          toast('Пользователь сохранён');
          await loadAdminUsers();
        } catch (error) {
          if (errorBox) errorBox.textContent = error.message;
          if (submit) submit.disabled = false;
        }
      });
    }

    if (usersSection) {
      usersSection.addEventListener('click', async function (event) {
        const edit = event.target.closest('[data-user-edit]');
        if (edit) {
          const id = String(edit.getAttribute('data-user-edit'));
          const item = adminUsers.find(function (row) { return String(row.id) === id; });
          if (item) openUserModal(item);
          return;
        }
        const toggle = event.target.closest('[data-user-toggle]');
        if (toggle) {
          const id = String(toggle.getAttribute('data-user-toggle'));
          const item = adminUsers.find(function (row) { return String(row.id) === id; });
          if (!item) return;
          const nextActive = !item.is_active;
          toggle.disabled = true;
          try {
            await adminApi('/api/admin/users/' + encodeURIComponent(id), {
              method: 'PATCH',
              body: { is_active: nextActive }
            });
            toast(nextActive ? 'Пользователь активирован' : 'Пользователь заблокирован');
            await loadAdminUsers();
          } catch (error) {
            toast(error.message, 'error');
            toggle.disabled = false;
          }
          return;
        }
        const remove = event.target.closest('[data-user-delete]');
        if (remove) {
          const id = String(remove.getAttribute('data-user-delete'));
          const item = adminUsers.find(function (row) { return String(row.id) === id; });
          openConfirmModal(
            'Удалить пользователя?',
            'Учётная запись «' + (item ? item.login : id) + '» будет удалена вместе со счётчиками, квитанциями, платежами и подписками. Заявки и обращения останутся обезличенными.',
            'Удалить',
            async function () {
              await adminApi('/api/admin/users/' + encodeURIComponent(id), { method: 'DELETE' });
              toast('Пользователь удалён');
              await loadAdminUsers();
            }
          );
        }
      });
    }

    /* ------------------------------------------------- вкладки */

    tabsEls.forEach(function (tab) {
      tab.addEventListener('click', function () {
        activateTab(tab.getAttribute('data-admin-tab'));
      });
    });

    // меняю статус заявки по кнопке
    if (list) {
      list.addEventListener('click', async function (event) {
        const button = event.target.closest('[data-admin-status]');
        if (!button) return;
        const id = button.getAttribute('data-id');
        const status = button.getAttribute('data-admin-status');
        button.disabled = true;
        try {
          await adminApi('/api/admin/requests/' + encodeURIComponent(id), {
            method: 'PATCH',
            body: { status: status }
          });
          toast('Статус заявки изменён');
          await loadAdminRequests();
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    if (filter) filter.addEventListener('change', loadAdminRequests);

    loadedTabs.requests = true;
    loadedTabs.feedback = true;
    await loadAdminRequests();
    await loadAdminFeedback();
  }

  // поиск

  // показываю результаты поиска
  function renderSearchResults(query, index) {
    const results = $('#search-results');
    if (!results) return;
    const q = String(query || '').trim();
    if (!q) {
      results.innerHTML = '<p>Введите запрос, чтобы увидеть результаты.</p>';
      return;
    }
    const terms = q.toLowerCase().split(/\s+/).filter(function (term) { return term.length > 1; });
    if (!terms.length) {
      results.innerHTML = '<p>Слишком короткий запрос.</p>';
      return;
    }

    const pages = (index && index.pages) || [];
    const found = [];
    pages.forEach(function (page) {
      const title = String(page.title || '');
      const text = String(page.text || '');
      const haystack = (title + ' ' + text + ' ' + page.url).toLowerCase();
      if (!terms.every(function (term) { return haystack.indexOf(term) !== -1; })) return;
      found.push({
        page: page,
        titleMatch: terms.every(function (term) { return title.toLowerCase().indexOf(term) !== -1; })
      });
    });
    found.sort(function (a, b) {
      if (a.titleMatch !== b.titleMatch) return a.titleMatch ? -1 : 1;
      return String(b.page.sort || '').localeCompare(String(a.page.sort || ''));
    });

    if (!found.length) {
      results.innerHTML = '<p>По запросу «' + escapeHtml(q) + '» ничего не найдено.</p>';
      return;
    }

    const limited = found.slice(0, 60);
    results.innerHTML = '<p>Найдено результатов: <b>' + found.length + '</b></p>' +
      limited.map(function (item) {
        const page = item.page;
        const text = String(page.text || '');
        const lower = text.toLowerCase();
        let pos = -1;
        terms.forEach(function (term) {
          const index = lower.indexOf(term);
          if (index !== -1 && (pos === -1 || index < pos)) pos = index;
        });
        const start = pos > 150 ? pos - 150 : 0;
        const snippet = (start > 0 ? '…' : '') + text.slice(start, start + 360) + (start + 360 < text.length ? '…' : '');
        return '<div class="search-result">' +
          '<h3><a href="' + escapeHtml(page.url) + '">' + highlight(page.title || page.url, q) + '</a></h3>' +
          '<p>' + highlight(snippet, q) + '</p>' +
          '<small>' + escapeHtml(page.url) + '</small>' +
          '</div>';
      }).join('');
  }

  // подсвечиваю найденные слова
  function highlight(text, query) {
    let out = escapeHtml(text);
    const terms = String(query || '').trim().split(/\s+/).filter(function (term) { return term.length > 1; });
    terms.forEach(function (term) {
      out = out.replace(new RegExp('(' + escapeRegExp(escapeHtml(term)) + ')', 'gi'), '<mark>$1</mark>');
    });
    return out;
  }

  // открываю страницу поиска
  async function renderSearchPage() {
    const params = new URLSearchParams(window.location.search);
    const query = params.get('q') || '';
    const headerInput = $('#search-form-q');
    if (headerInput) {
      headerInput.value = query;
      headerInput.dispatchEvent(new Event('input'));
    }
    const pageFormInput = $('.site-search-form input[name="q"]');
    if (pageFormInput) pageFormInput.value = query;

    const results = $('#search-results');
    if (!results) return;
    if (!query.trim()) {
      results.innerHTML = '<p>Введите запрос, чтобы увидеть результаты.</p>';
      return;
    }
    results.innerHTML = '<p>Поиск…</p>';
    try {
      const index = await loadIndex();
      renderSearchResults(query, index);
    } catch (error) {
      results.innerHTML = '<p class="form-message error">' + escapeHtml(error.message) + '</p>';
    }
  }

  // pagination

  // собираю ссылки пагинации
  function buildPagination(current, pages) {
    let html = '<span>Страницы:</span>';
    if (current > 1) html += '<a href="?PAGEN_1=' + (current - 1) + '">&larr;</a>';
    for (let i = 1; i <= pages; i += 1) {
      html += i === current
        ? '<span class="selected">' + i + '</span>'
        : '<a href="?PAGEN_1=' + i + '">' + i + '</a>';
    }
    if (current < pages) html += '<a href="?PAGEN_1=' + (current + 1) + '">&rarr;</a>';
    return html;
  }

  // включаю пагинацию списков
  async function initListPagination() {
    const list = $('#content .list-items');
    if (!list) return;
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const requestedPage = parseInt(params.get('PAGEN_1') || '1', 10) || 1;

    let items = null;
    try {
      const index = await loadIndex();
      if (path === '/news/') items = index.news;
      else if (index.documents && index.documents[path]) items = index.documents[path];
    } catch (e) {
      return;
    }
    if (!items || !items.length) return;

    const perPage = 20;
    const totalPages = Math.ceil(items.length / perPage);
    const current = Math.min(Math.max(requestedPage, 1), totalPages);
    const slice = items.slice((current - 1) * perPage, current * perPage);

    list.innerHTML = slice.map(function (item) {
      return '<div class="list-item">' +
        (item.date ? '<span class="date-time">' + escapeHtml(item.date) + '</span>' : '') +
        '<h3 class="list-item-title"><a href="' + escapeHtml(item.url) + '">' + escapeHtml(item.title) + '</a></h3>' +
        (item.text ? '<div class="list-item-text">' + escapeHtml(item.text) + '</div>' : '') +
        '</div>';
    }).join('');

    const nav = $('#content .page-navigation');
    if (nav) nav.innerHTML = buildPagination(current, totalPages);
  }

  // feedback

  // включаю форму обратной связи
  function initContactsFeedback() {
    const container = $('#contacts-page-feedback');
    if (!container) return;
    const form = $('form', container);
    if (!form) return;

    const params = new URLSearchParams(window.location.search);
    if (params.get('sent') === '1') toast('Сообщение отправлено');
    if (params.get('sent') === '0') toast('Не удалось отправить сообщение', 'error');

    // отправляю обратную связь
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const name = (form.elements.user_name && form.elements.user_name.value || '').trim();
      const email = (form.elements.user_email && form.elements.user_email.value || '').trim();
      const message = (form.elements.MESSAGE && form.elements.MESSAGE.value || '').trim();
      const consent = !!$('.form-confirm__checkbox', form) && $('.form-confirm__checkbox', form).checked;

      let messageBox = $('.form-message', container);
      if (!messageBox) {
        messageBox = document.createElement('div');
        messageBox.className = 'form-message';
        form.parentNode.insertBefore(messageBox, form);
      }
      messageBox.className = 'form-message';
      messageBox.textContent = '';

      if (!name || !email || !message) {
        messageBox.classList.add('error');
        messageBox.textContent = 'Заполните имя, e-mail и сообщение.';
        return;
      }
      if (!consent) {
        messageBox.classList.add('error');
        messageBox.textContent = 'Необходимо согласие на обработку персональных данных.';
        return;
      }

      const submit = $('button[type="submit"]', form);
      if (submit) submit.disabled = true;

      try {
        const response = await fetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name, email: email, message: message, consent: true })
        });
        const data = await response.json().catch(function () { return null; });
        if (!response.ok) {
          messageBox.classList.add('error');
          messageBox.textContent = (data && data.error) || 'Ошибка запроса';
          return;
        }
        form.reset();
        messageBox.classList.add('success');
        messageBox.textContent = 'Сообщение отправлено. Спасибо!';
        toast('Сообщение отправлено');
      } catch (error) {
        messageBox.classList.add('error');
        messageBox.textContent = error.message;
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  // подставляю текущую дату
  function fillDateNow() {
    const now = new Date();
    const text = pad(now.getDate()) + '.' + pad(now.getMonth() + 1) + '.' + String(now.getFullYear()).slice(-2);
    $$('[data-date-now]').forEach(function (element) { element.textContent = text; });
  }

  // включаю мобильное меню
  function initMenu() {
    const toggle = $('.mobile-menu-toggle');
    const menu = $('#top-links .menu');
    if (!toggle || !menu) return;
    toggle.addEventListener('click', function () {
      menu.classList.toggle('open');
    });
    document.addEventListener('click', function (event) {
      if (!menu.contains(event.target) && !toggle.contains(event.target)) menu.classList.remove('open');
    });
  }

  // включаю баннер cookie
  function initCookieBanner() {
    const banner = $('.cookie-agreement');
    if (!banner) return;
    let agreed = false;
    try {
      agreed = localStorage.getItem('pp_cookie_agreed') === '1';
    } catch (e) {
      agreed = false;
    }
    if (agreed) {
      banner.classList.add('hidden');
      return;
    }
    const button = $('.cookie-agreement__button', banner);
    if (button) {
      button.addEventListener('click', function () {
        banner.classList.add('hidden');
        try {
          localStorage.setItem('pp_cookie_agreed', '1');
        } catch (e) {
          // ignore
        }
      });
    }
  }

  // прячу подписи в поиске
  function initSearchLabels() {
    $$('#search-form input').forEach(function (input) {
      const label = input.parentElement ? $('label', input.parentElement) : null;
      if (!label) return;
      const sync = function () {
        label.style.display = input.value ? 'none' : 'block';
      };
      input.addEventListener('input', sync);
      sync();
    });
  }

  // включаю клики в шапке
  function initHeaderEvents() {
    const box = $('#logged-as');
    if (!box) return;
    box.addEventListener('click', function (event) {
      const login = event.target.closest('[data-login]');
      if (login) {
        event.preventDefault();
        openAuthModal('login');
        return;
      }
      const logout = event.target.closest('[data-logout]');
      if (logout) {
        event.preventDefault();
        doLogout();
      }
    });
  }

  // запускаю нужную страницу
  async function initPage() {
    const path = window.location.pathname;
    if (path === '/search/' || path === '/search/index.html') {
      await renderSearchPage();
      return;
    }
    if (path.indexOf('/personal/') === 0) {
      initPersonalPage(path);
      return;
    }
    if (path === '/admin/' || path === '/admin/index.html') {
      await renderAdminPage();
      return;
    }
    if (path === '/news/' || path.indexOf('/documents/') === 0 || path === '/documents') {
      await initListPagination();
    }
  }

  // общий запуск сайта
  async function init() {
    // Точка входа: выполняется один раз после загрузки страницы.
    fillDateNow();
    initMenu();
    initCookieBanner();
    initSearchLabels();
    initHeaderEvents();
    initContactsFeedback();
    initRequestFab();

    await refreshUser();
    renderAuthArea();
    initPage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
