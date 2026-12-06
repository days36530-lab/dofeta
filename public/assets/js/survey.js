(() => {
  const Profile = window.DofetaProfile;
  if (!Profile) return;

  const STORAGE_KEY = 'dofeta:anonymous-profile:v1';
  const COOLDOWN = 30 * 24 * 60 * 60 * 1000;
  let memoryRecord = null;
  let root;
  let answers = {};
  let steps = [];
  let stepIndex = 0;
  let editing = false;
  let opened = false;
  let previousFocus = null;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const readRecord = () => {
    try {
      const record = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (record && typeof record === 'object') {
        memoryRecord = record;
        return record;
      }
    } catch {}
    return memoryRecord;
  };
  const writeRecord = record => {
    memoryRecord = record;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(record)); } catch {}
  };
  const getProfile = () => {
    const record = readRecord();
    return record?.status === 'complete' ? Profile.sanitizeAnswers(record.answers) : null;
  };
  const announce = message => {
    let status = document.getElementById('dofeta-survey-status');
    if (!status) {
      status = document.createElement('p');
      status.id = 'dofeta-survey-status';
      status.className = 'survey-status';
      status.setAttribute('role', 'status');
      document.body.append(status);
    }
    status.textContent = message;
    status.hidden = false;
    clearTimeout(status._hideTimer);
    status._hideTimer = setTimeout(() => { status.hidden = true; }, 7000);
  };
  const buildRoot = () => {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'dofeta-survey-root';
    root.className = 'survey-overlay';
    root.hidden = true;
    document.body.append(root);
    root.addEventListener('keydown', onKeydown);
    return root;
  };
  const optionCard = (question, option, selected, index) => {
    const id = `survey-${question.id}-${index}`;
    const checked = selected.includes(option.value);
    const type = question.type === 'multiple' ? 'checkbox' : 'radio';
    return `<label class="survey-option${checked ? ' selected' : ''}" for="${id}"><input id="${id}" class="survey-choice" type="${type}" name="survey-${question.id}" value="${esc(option.value)}" ${checked ? 'checked' : ''}><span class="survey-option-icon" aria-hidden="true">${esc(option.icon || '•')}</span><span>${esc(option.label)}</span></label>`;
  };
  const otherField = field => {
    const label = field === 'roleOther' ? 'Коротко укажите, кто вы' : 'Коротко укажите сферу';
    const value = typeof answers[field] === 'string' ? answers[field] : '';
    return `<label class="survey-other">${label}<input data-other="${field}" type="text" maxlength="40" autocomplete="off" value="${esc(value)}" placeholder="До 40 символов"><small>Не указывайте имя, телефон, почту или ссылку.</small><span class="survey-error" data-error="${field}" aria-live="polite"></span></label>`;
  };
  const renderManufacturing = () => {
    const question = Profile.QUESTIONS.find(item => item.id === 'industries');
    const selected = Array.isArray(answers.manufacturingDetail) ? answers.manufacturingDetail : [];
    if (!(answers.industries || []).includes('manufacturing')) return '';
    return `<fieldset class="survey-followup"><legend>${esc(question.followUp.title)}</legend><div class="survey-options">${question.followUp.options.map((option, index) => {
      const id = `survey-detail-${index}`;
      const checked = selected.includes(option.value);
      return `<label class="survey-option${checked ? ' selected' : ''}" for="${id}"><input id="${id}" class="survey-detail" type="checkbox" value="${esc(option.value)}" ${checked ? 'checked' : ''}><span>${esc(option.label)}</span></label>`;
    }).join('')}</div></fieldset>`;
  };
  const renderFinal = () => {
    const summary = Profile.personalize(answers);
    const cards = summary?.cards.slice(0, 2).map(card => `<li>${esc(card.title)}</li>`).join('') || '<li>Подборку проектов под ваши интересы</li>';
    return `<div class="survey-final"><div class="survey-final-icon" aria-hidden="true">✓</div><h2 id="survey-title">Готово! Мы подготовили площадку под вас</h2><p>Для вас: ${esc(summary?.headline || 'подходящие проекты и подсказки')}</p><ul>${cards}</ul><label class="survey-consent"><input id="survey-consent" type="checkbox"><span>Помочь улучшить площадку: отправить анонимные ответы</span></label><p class="survey-privacy">По умолчанию ответы остаются только в этом браузере. При согласии сервер получит только категории ответов, без идентификаторов и свободного текста.</p></div>`;
  };
  const render = (focusValue = '') => {
    const element = buildRoot();
    const final = stepIndex >= steps.length;
    const currentId = steps[stepIndex];
    const question = Profile.QUESTIONS.find(item => item.id === currentId);
    const progress = final ? 100 : Math.round((stepIndex / Math.max(steps.length, 1)) * 100);
    const content = final
      ? renderFinal()
      : `<div class="survey-kicker">Шаг ${stepIndex + 1} из ${steps.length}</div><div class="survey-progress" role="progressbar" aria-label="Прогресс опроса" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div><h2 id="survey-title">${esc(question.title)}</h2><div class="survey-options">${question.options.map((option, index) => optionCard(question, option, Array.isArray(answers[currentId]) ? answers[currentId] : answers[currentId] ? [answers[currentId]] : [], index)).join('')}</div>${question.id === 'role' && answers.role === 'other' ? otherField('roleOther') : ''}${question.id === 'industries' && (answers.industries || []).includes('other') ? otherField('industryOther') : ''}${question.id === 'industries' ? renderManufacturing() : ''}<p class="survey-error" data-error="step" aria-live="polite"></p>`;
    element.innerHTML = `<section class="survey-dialog" role="dialog" aria-modal="true" aria-labelledby="survey-title" tabindex="-1"><button class="survey-close" type="button" aria-label="Пропустить опрос">×</button>${content}<div class="survey-actions"><button class="btn" type="button" data-action="back" ${stepIndex === 0 ? 'disabled' : ''}>Назад</button><button class="btn" type="button" data-action="skip">Пропустить</button><button class="btn p" type="button" data-action="${final ? 'finish' : 'next'}">${final ? 'Начать' : 'Далее'}</button></div></section>`;
    element.querySelector('.survey-close').onclick = skip;
    element.querySelector('[data-action="skip"]').onclick = skip;
    element.querySelector('[data-action="back"]').onclick = back;
    element.querySelector('[data-action="next"]')?.addEventListener('click', next);
    element.querySelector('[data-action="finish"]')?.addEventListener('click', finish);
    element.querySelectorAll('.survey-choice').forEach(input => input.addEventListener('change', updateCurrent));
    element.querySelectorAll('.survey-detail').forEach(input => input.addEventListener('change', updateCurrent));
    element.querySelectorAll('[data-other]').forEach(input => input.addEventListener('input', () => {
      input.value = input.value.slice(0, 40);
      answers[input.dataset.other] = input.value;
      const error = element.querySelector(`[data-error="${input.dataset.other}"]`);
      if (error) error.textContent = Profile.safeOtherText(input.value) ? '' : 'Уберите ссылки и контактные данные.';
    }));
    if (opened) {
      const focusedOption = focusValue && [...element.querySelectorAll('.survey-choice,.survey-detail')].find(input => input.value === focusValue);
      (focusedOption || element.querySelector('.survey-choice:checked') || element.querySelector('[data-action="finish"]') || element.querySelector('[data-action="next"]') || element.querySelector('.survey-dialog')).focus();
    }
  };
  const updateCurrent = event => {
    const currentId = steps[stepIndex];
    if (!currentId) return;
    const previousRole = currentId === 'role' ? answers.role : undefined;
    const question = Profile.QUESTIONS.find(item => item.id === currentId);
    const selected = [...root.querySelectorAll('.survey-choice:checked')].map(input => input.value);
    if (question.type === 'multiple') answers[currentId] = selected;
    else if (selected.length) answers[currentId] = selected[0];
    else delete answers[currentId];
    for (const input of root.querySelectorAll('[data-other]')) answers[input.dataset.other] = input.value;
    if (currentId === 'industries') {
      answers.manufacturingDetail = [...root.querySelectorAll('.survey-detail:checked')].map(input => input.value);
      if (!answers.industries.includes('manufacturing')) delete answers.manufacturingDetail;
    }
    if (currentId === 'role') {
      if (previousRole !== answers.role || !['founder', 'employee', 'worker', 'freelancer'].includes(answers.role)) {
        delete answers.organization;
        delete answers.industries;
        delete answers.industryOther;
        delete answers.manufacturingDetail;
      }
      if (answers.role === 'developer') delete answers.experience;
    }
    if (currentId === 'organization' && answers.organization === 'none') {
      delete answers.industries;
      delete answers.industryOther;
      delete answers.manufacturingDetail;
    }
    steps = Profile.getVisibleSteps(answers);
    if (event?.target?.classList.contains('survey-choice') || event?.target?.classList.contains('survey-detail')) render(event.target.value);
  };
  const validateStep = () => {
    const current = steps[stepIndex];
    const error = root.querySelector('[data-error="step"]');
    let valid = false;
    if (current === 'role') valid = !!answers.role && (answers.role !== 'other' || Profile.safeOtherText(answers.roleOther || ''));
    if (current === 'organization') valid = !!answers.organization;
    if (current === 'industries') valid = Array.isArray(answers.industries) && answers.industries.length > 0 && answers.industries.length <= 3
      && (!answers.industries.includes('other') || Profile.safeOtherText(answers.industryOther || ''));
    if (current === 'goals') valid = Array.isArray(answers.goals) && answers.goals.length > 0 && answers.goals.length <= 2;
    if (current === 'experience') valid = !!answers.experience;
    if (error) error.textContent = valid ? '' : current === 'industries' ? 'Выберите от 1 до 3 вариантов.'
      : current === 'goals' ? 'Выберите не больше 2 целей.'
        : 'Выберите вариант, чтобы продолжить.';
    return valid;
  };
  const next = () => {
    updateCurrent();
    if (!validateStep()) return;
    const current = steps[stepIndex];
    if (current === 'role' && answers.role !== 'other') delete answers.roleOther;
    if (current === 'industries' && !answers.industries.includes('other')) delete answers.industryOther;
    steps = Profile.getVisibleSteps(answers);
    stepIndex = Math.min(stepIndex + 1, steps.length);
    render();
  };
  const back = () => {
    updateCurrent();
    stepIndex = Math.max(0, stepIndex - 1);
    render();
  };
  const close = () => {
    opened = false;
    if (root) root.hidden = true;
    document.body.classList.remove('survey-open');
    if (previousFocus?.isConnected) previousFocus.focus();
    previousFocus = null;
  };
  const skip = () => {
    if (!editing) writeRecord({ version: 1, status: 'skipped', skipUntil: Date.now() + COOLDOWN });
    close();
  };
  const finish = () => {
    updateCurrent();
    const clean = Profile.sanitizeAnswers(answers);
    if (!clean) {
      announce('Не удалось сохранить ответы. Проверьте выбранные варианты и попробуйте ещё раз.');
      return;
    }
    writeRecord({ version: 1, status: 'complete', answers: clean });
    const optedIn = !!root.querySelector('#survey-consent')?.checked;
    close();
    window.dispatchEvent(new CustomEvent('dofeta:profile-changed', { detail: { profile: clean } }));
    if (optedIn) {
      const payload = Profile.surveyPayload(clean);
      fetch('/api/survey', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer'
      }).then(response => {
        if (!response.ok) throw new Error('SURVEY_SEND_FAILED');
        announce('Спасибо! Анонимные ответы отправлены.');
      }).catch(() => announce('Профиль сохранён на устройстве. Не удалось отправить анонимные ответы.'));
    }
  };
  const onKeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      skip();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...root.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const start = ({ edit = false, auto = false } = {}) => {
    const existing = getProfile();
    if (auto && (existing || (readRecord()?.status === 'skipped' && readRecord().skipUntil > Date.now()))) return false;
    editing = edit;
    answers = existing ? { ...existing, industries: [...(existing.industries || [])], goals: [...existing.goals], manufacturingDetail: [...(existing.manufacturingDetail || [])] } : {};
    steps = Profile.getVisibleSteps(answers);
    stepIndex = 0;
    previousFocus = document.activeElement;
    opened = true;
    document.body.classList.add('survey-open');
    buildRoot().hidden = false;
    render();
    return true;
  };
  const reset = () => {
    memoryRecord = null;
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    window.dispatchEvent(new CustomEvent('dofeta:profile-changed', { detail: { profile: null } }));
  };
  const storageAvailable = () => {
    try {
      const key = `${STORAGE_KEY}:check`;
      localStorage.setItem(key, '1');
      localStorage.removeItem(key);
      return true;
    } catch { return false; }
  };

  window.DofetaSurvey = { getProfile, start, reset, storageAvailable };
  const autoStart = () => {
    if (document.body?.dataset.onboarding === 'true') setTimeout(() => start({ auto: true }), 1800);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoStart, { once: true });
  else autoStart();
})();
