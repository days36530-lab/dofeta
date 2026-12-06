(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const messages = {
    AUTH_DATABASE_REQUIRED: 'Аккаунты пока недоступны: владельцу нужно подключить базу данных.',
    PHONE_AUTH_NOT_CONFIGURED: 'Телефонный вход ещё не настроен: нужны Supabase Auth и SMS-провайдер.',
    OTP_SEND_FAILED: 'Не удалось отправить SMS. Проверьте номер и настройки SMS-провайдера.',
    SUPABASE_AUTH_UNAVAILABLE: 'Сервис SMS временно недоступен. Попробуйте позже.',
    OTP_INVALID: 'Код неверный или уже истёк. Запросите новый SMS-код.',
    PHONE_INVALID: 'Введите телефон в международном формате, например +14155552671.',
    PHONE_ACCOUNT_CONFLICT: 'Этот телефон уже связан с другим способом входа. Обратитесь в поддержку.',
    PROFILE_INVALID: 'Проверьте имя и настройки приватности.',
    EMAIL_INVALID: 'Введите корректный email.',
    EMAIL_REQUIRED_FOR_CONNECT: 'Для подключения выплат сначала добавьте контактный email.',
    ACCOUNT_ALREADY_EXISTS: 'Этот email уже используется.',
    EMAIL_OR_PASSWORD_INVALID: 'Проверьте email и пароль.',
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
    if (!response.ok) {
      const code = payload.error || `HTTP_${response.status}`;
      const error = new Error(messages[code] || code);
      error.code = code;
      throw error;
    }
    return payload;
  };

  async function mount(container, onChange = () => {}) {
    if (typeof container === 'string') container = document.querySelector(container);
    if (!container) return null;
    let user = null;
    let profileMode = 'standard';
    let legacyMode = null;
    let pendingProfile = null;
    let notice = '';
    let unavailable = false;

    const render = () => {
      const noticeMarkup = notice ? `<p class="m" data-auth-notice role="status">${escape(notice)}</p>` : '';
      if (user) {
        const name = user.name || 'Участник';
        container.innerHTML = `<div class="card">
          <div class="row"><span><b>Аккаунт продавца</b> · ${escape(user.email || 'email не добавлен')}</span><button class="btn" data-auth-logout>Выйти</button></div>
          <p class="m">Режим: ${user.profileMode === 'anonymous' ? 'анонимный псевдоним' : 'обычный профиль'}. Телефон не показывается другим пользователям. Stripe может запросить юридические данные для выплат.</p>
          <form data-profile-form>
            <p><label>${user.profileMode === 'anonymous' ? 'Псевдоним' : 'Имя'} <input name="name" maxlength="60" required value="${escape(name)}"></label></p>
            <p><label><input name="profilePublic" type="checkbox" style="width:auto" ${user.profilePublic ? 'checked' : ''}> Показывать это имя в объявлениях</label></p>
            <button class="btn" type="submit">Сохранить приватность</button>
          </form>
          ${user.email
            ? '<p class="m">Контактный email приватен и используется для выплат.</p>'
            : '<form data-email-form><p><label>Контактный email для выплат <input name="email" type="email" autocomplete="email" required maxlength="254"></label></p><button class="btn" type="submit">Добавить email</button></form>'}
          ${noticeMarkup}
        </div>`;
        container.querySelector('[data-auth-logout]').onclick = async () => {
          try {
            await request('POST', '/api/auth/logout', {});
            user = null;
            notice = '';
            render();
            onChange(user);
          } catch (error) { notice = error.message; render(); }
        };
        container.querySelector('[data-profile-form]').onsubmit = async event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            const result = await request('POST', '/api/auth/profile', {
              name: form.get('name'),
              profilePublic: form.get('profilePublic') === 'on',
            });
            user = result.user;
            notice = 'Настройки профиля сохранены.';
            render();
            onChange(user);
          } catch (error) { notice = error.message; render(); }
        };
        const emailForm = container.querySelector('[data-email-form]');
        if (emailForm) emailForm.onsubmit = async event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            const result = await request('POST', '/api/auth/contact-email', { email: form.get('email') });
            user = result.user;
            notice = 'Контактный email сохранён. Он не будет опубликован в профиле.';
            render();
            onChange(user);
          } catch (error) { notice = error.message; render(); }
        };
        return;
      }

      if (legacyMode) {
        const registering = legacyMode === 'register';
        container.innerHTML = `<div class="card">
          <h3>${registering ? 'Старый способ регистрации по email' : 'Вход в старый аккаунт'}</h3>
          <div class="row"><button class="btn ${!registering ? 'p' : ''}" type="button" data-legacy-mode="login">Войти</button><button class="btn ${registering ? 'p' : ''}" type="button" data-legacy-mode="register">Создать аккаунт по email</button></div>
          <form data-legacy-form>
            <p><label>Email <input name="email" type="email" autocomplete="email" required maxlength="254"></label></p>
            ${registering ? '<p><label>Имя <input name="name" autocomplete="name" maxlength="60"></label></p>' : ''}
            <p><label>Пароль <input name="password" type="password" autocomplete="${registering ? 'new-password' : 'current-password'}" minlength="${registering ? '12' : '1'}" maxlength="128" required></label></p>
            <button class="btn p" type="submit" ${unavailable ? 'disabled' : ''}>${registering ? 'Создать аккаунт' : 'Войти'}</button>
            <button class="btn" type="button" data-phone-back>Регистрация по телефону</button>
          </form>
          ${noticeMarkup}
        </div>`;
        container.querySelectorAll('[data-legacy-mode]').forEach(button => button.onclick = () => { legacyMode = button.dataset.legacyMode; notice = ''; render(); });
        container.querySelector('[data-phone-back]').onclick = () => { legacyMode = null; notice = ''; render(); };
        container.querySelector('[data-legacy-form]').onsubmit = async event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            const result = await request('POST', `/api/auth/${legacyMode}`, {
              email: form.get('email'),
              password: form.get('password'),
              name: form.get('name') || '',
            });
            user = result.user;
            notice = '';
            render();
            onChange(user);
          } catch (error) { notice = error.message; render(); }
        };
        return;
      }

      const step = pendingProfile ? 'code' : 'phone';
      const modeButtons = step === 'phone'
        ? `<div class="row"><button class="btn ${profileMode === 'standard' ? 'p' : ''}" type="button" data-profile-mode="standard">Обычный профиль</button><button class="btn ${profileMode === 'anonymous' ? 'p' : ''}" type="button" data-profile-mode="anonymous">Анонимный профиль</button></div>`
        : '';
      const inputs = step === 'code'
        ? `<p>Код отправлен на ${escape(pendingProfile.phone)}. Он истечёт согласно настройкам Supabase.</p>
           <p><label>SMS-код <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{4,10}" required></label></p>
           <button class="btn p" type="submit" ${unavailable ? 'disabled' : ''}>Подтвердить код</button>
           <button class="btn" type="button" data-auth-resend ${unavailable ? 'disabled' : ''}>Отправить код повторно</button>
           <button class="btn" type="button" data-auth-back>Изменить номер</button>`
        : `<p><label>Телефон в международном формате <input name="phone" type="tel" autocomplete="tel" placeholder="+14155552671" pattern="\\+[1-9][0-9]{7,14}" required></label></p>
           ${profileMode === 'standard' ? '<p><label>Имя <input name="name" autocomplete="name" maxlength="60" required></label></p>' : '<p class="m">Будет создан случайный псевдоним. Ваш телефон и личность не показываются покупателям.</p>'}
           <p><label><input name="profilePublic" type="checkbox" style="width:auto"> Показывать имя или псевдоним в объявлениях</label></p>
           <button class="btn p" type="submit" ${unavailable ? 'disabled' : ''}>Отправить SMS-код</button>`;
      container.innerHTML = `<div class="card">
        <h3>Создать аккаунт / войти</h3>
        ${modeButtons}
        <form data-phone-form>${inputs}</form>
        <p class="m">В обоих режимах требуется подтверждение телефона по SMS. Номер остаётся приватным; анонимный режим использует псевдоним. Это псевдонимность для других пользователей, а не анонимность от Supabase/SMS-провайдера. Stripe может запросить юридические данные для выплат.</p>
        <button class="btn" type="button" data-legacy>У меня уже есть аккаунт по email</button>
        ${noticeMarkup}
      </div>`;
      container.querySelectorAll('[data-profile-mode]').forEach(button => button.onclick = () => {
        profileMode = button.dataset.profileMode;
        render();
      });
      container.querySelector('[data-legacy]').onclick = () => { legacyMode = 'login'; notice = ''; render(); };
      container.querySelector('[data-auth-back]')?.addEventListener('click', () => { pendingProfile = null; notice = ''; render(); });
      container.querySelector('[data-auth-resend]')?.addEventListener('click', async () => {
        try {
          await request('POST', '/api/auth/phone/start', pendingProfile);
          notice = 'Новый SMS-код отправлен.';
        } catch (error) { notice = error.message; }
        render();
      });
      container.querySelector('[data-phone-form]').onsubmit = async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (step === 'phone') {
          pendingProfile = {
            phone: String(form.get('phone') || '').trim(),
            profileMode,
            name: String(form.get('name') || '').trim(),
            profilePublic: form.get('profilePublic') === 'on',
          };
          try {
            await request('POST', '/api/auth/phone/start', pendingProfile);
            notice = 'Введите код из SMS.';
          } catch (error) {
            pendingProfile = null;
            notice = error.message;
          }
          render();
          return;
        }
        try {
          const result = await request('POST', '/api/auth/phone/verify', {
            ...pendingProfile,
            code: String(form.get('code') || '').trim(),
          });
          user = result.user;
          pendingProfile = null;
          notice = '';
          render();
          onChange(user);
        } catch (error) { notice = error.message; render(); }
      };
    };

    try {
      const result = await request('GET', '/api/auth/me');
      user = result.user;
      render();
      return user;
    } catch (error) {
      if (error.code === 'AUTH_DATABASE_REQUIRED') {
        unavailable = true;
        notice = error.message;
        render();
        return null;
      }
      container.innerHTML = `<div class="note">${escape(error.message)}</div>`;
      return null;
    }
  }

  window.DofetaAuth = { mount, request };
})();
