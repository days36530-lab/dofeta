(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const messages = {
    AUTH_DATABASE_REQUIRED: 'Аккаунты пока недоступны: серверу нужна настроенная база данных.',
    ACCOUNT_ALREADY_EXISTS: 'Аккаунт с таким email уже существует.',
    EMAIL_OR_PASSWORD_INVALID: 'Проверьте email и пароль (не менее 12 символов).',
    INVALID_CREDENTIALS: 'Неверный email или пароль.',
    RATE_LIMIT: 'Слишком много попыток. Попробуйте позже.',
    ORIGIN_INVALID: 'Запрос отклонён проверкой безопасности.',
  };
  const request = async (method, url, data) => {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: data ? { 'Content-Type': 'application/json' } : {},
      body: data ? JSON.stringify(data) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(messages[payload.error] || payload.error || `HTTP ${response.status}`);
    return payload;
  };

  async function mount(container, onChange = () => {}) {
    if (typeof container === 'string') container = document.querySelector(container);
    if (!container) return null;
    let mode = 'login';
    let user = null;
    const render = () => {
      if (user) {
        container.innerHTML = `<div class="card"><div class="row"><span><b>Аккаунт</b> · ${escape(user.email)}</span><button class="btn" data-auth-logout>Выйти</button></div><p class="m">Email не подтверждён: подтвердите его после настройки почтового сервиса.</p></div>`;
        container.querySelector('[data-auth-logout]').onclick = async () => {
          try { await request('POST', '/api/auth/logout', {}); user = null; render(); onChange(user); }
          catch (error) { showError(error); }
        };
        return;
      }
      container.innerHTML = `<div class="card"><h3>Аккаунт продавца</h3><div class="row"><button class="btn ${mode === 'login' ? 'p' : ''}" data-auth-mode="login">Войти</button><button class="btn ${mode === 'register' ? 'p' : ''}" data-auth-mode="register">Создать аккаунт</button></div><form data-auth-form><p><label>Email <input name="email" type="email" autocomplete="email" required maxlength="254"></label></p>${mode === 'register' ? '<p><label>Имя <input name="name" autocomplete="name" maxlength="60"></label></p>' : ''}<p><label>Пароль <input name="password" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" minlength="${mode === 'register' ? '12' : '1'}" maxlength="128" required></label></p><button class="btn p" type="submit">${mode === 'register' ? 'Создать аккаунт' : 'Войти'}</button> <span data-auth-error class="m" role="status"></span></form><p class="m">Пароль хранится только в виде scrypt-хеша. Подтверждение email и восстановление пароля пока требуют настройки почтового сервиса.</p></div>`;
      container.querySelectorAll('[data-auth-mode]').forEach(button => button.onclick = () => { mode = button.dataset.authMode; render(); });
      container.querySelector('[data-auth-form]').onsubmit = async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const errorNode = container.querySelector('[data-auth-error]');
        errorNode.textContent = 'Загрузка…';
        try {
          const result = await request('POST', `/api/auth/${mode}`, {
            email: form.get('email'), password: form.get('password'), name: form.get('name') || '',
          });
          user = result.user;
          render();
          onChange(user);
        } catch (error) { errorNode.textContent = error.message; }
      };
    };
    const showError = error => {
      container.innerHTML = `<div class="note">${escape(error.message)}</div>`;
    };
    try {
      const result = await request('GET', '/api/auth/me');
      user = result.user;
      render();
      return user;
    } catch (error) {
      showError(error);
      return null;
    }
  }

  window.DofetaAuth = { mount, request };
})();
