(() => {
  const QUESTIONS = [
    {
      id: 'role',
      title: 'Кто вы?',
      type: 'single',
      options: [
        { value: 'developer', icon: '👨‍💻', label: 'Программист / разработчик' },
        { value: 'founder', icon: '🚀', label: 'Основатель или владелец бизнеса' },
        { value: 'employee', icon: '💼', label: 'Сотрудник компании' },
        { value: 'worker', icon: '🏭', label: 'Работник производства' },
        { value: 'freelancer', icon: '🧰', label: 'Фрилансер / самозанятый' },
        { value: 'student', icon: '🎓', label: 'Студент / учусь' },
        { value: 'user', icon: '👤', label: 'Обычный пользователь, просто смотрю' },
        { value: 'other', icon: '✏️', label: 'Другое', textField: 'roleOther' }
      ]
    },
    {
      id: 'organization',
      title: 'Есть ли у вас компания или организация?',
      type: 'single',
      options: [
        { value: 'individual', icon: '👤', label: 'Частное лицо / ИП / самозанятый' },
        { value: 'small', icon: '🏪', label: 'Небольшая компания (до 50 человек)' },
        { value: 'medium', icon: '🏢', label: 'Средняя или крупная компания' },
        { value: 'startup', icon: '🚀', label: 'Стартап' },
        { value: 'public', icon: '🏛️', label: 'Государственная организация' },
        { value: 'nonprofit', icon: '🤝', label: 'Некоммерческая организация' },
        { value: 'none', icon: '➖', label: 'У меня нет компании' }
      ]
    },
    {
      id: 'industries',
      title: 'Чем занимается компания?',
      type: 'multiple',
      max: 3,
      options: [
        { value: 'it', icon: '💻', label: 'IT и софт' },
        { value: 'manufacturing', icon: '🏭', label: 'Производство' },
        { value: 'retail', icon: '🛍️', label: 'Торговля и магазины' },
        { value: 'services', icon: '🛠️', label: 'Услуги' },
        { value: 'construction', icon: '🏗️', label: 'Строительство и недвижимость' },
        { value: 'logistics', icon: '🚚', label: 'Транспорт и логистика' },
        { value: 'education', icon: '📚', label: 'Образование' },
        { value: 'media', icon: '🎨', label: 'Дизайн, медиа, творчество' },
        { value: 'finance', icon: '📊', label: 'Финансы и бухгалтерия' },
        { value: 'agro', icon: '🌱', label: 'Сельское хозяйство и еда' },
        { value: 'other', icon: '✏️', label: 'Другое', textField: 'industryOther' }
      ],
      followUp: {
        id: 'manufacturingDetail',
        title: 'Что ближе к вашему производству? (необязательно)',
        type: 'multiple',
        options: [
          { value: 'sewing', label: 'Шьём одежду' },
          { value: 'furniture', label: 'Мебель' },
          { value: 'metal', label: 'Металл и станки' },
          { value: 'food', label: 'Пищевое производство' },
          { value: 'other', label: 'Другое' }
        ]
      }
    },
    {
      id: 'goals',
      title: 'Зачем вы здесь?',
      type: 'multiple',
      max: 2,
      options: [
        { value: 'buy', icon: '🔎', label: 'Найти готовое решение или шаблон' },
        { value: 'sell', icon: '📦', label: 'Продавать свои проекты' },
        { value: 'hire', icon: '🧑‍💻', label: 'Найти разработчика' },
        { value: 'learn', icon: '📖', label: 'Учиться на примерах кода' },
        { value: 'site', icon: '🌐', label: 'Сделать сайт для бизнеса' },
        { value: 'browse', icon: '👀', label: 'Просто посмотреть' }
      ]
    },
    {
      id: 'experience',
      title: 'Как вы знакомы с программированием?',
      type: 'single',
      options: [
        { value: 'none', icon: '🌱', label: 'Никак' },
        { value: 'basic', icon: '🪴', label: 'Немного' },
        { value: 'good', icon: '🧩', label: 'Уверенно' },
        { value: 'pro', icon: '⚙️', label: 'Профессионально' }
      ]
    }
  ];
  const ROLE_OPTIONS = QUESTIONS[0].options;
  const ORG_OPTIONS = QUESTIONS[1].options;
  const INDUSTRY_OPTIONS = QUESTIONS[2].options;
  const GOAL_OPTIONS = QUESTIONS[3].options;
  const EXPERIENCE_OPTIONS = QUESTIONS[4].options;
  const ORG_ROLES = new Set(['founder', 'employee', 'worker', 'freelancer']);
  const DETAILS = new Set(['sewing', 'furniture', 'metal', 'food', 'other']);
  const TAG_OPTIONS = [
    { value: 'it', label: 'IT и софт' },
    { value: 'manufacturing', label: 'Производство' },
    { value: 'retail', label: 'Торговля' },
    { value: 'services', label: 'Услуги' },
    { value: 'construction', label: 'Строительство' },
    { value: 'logistics', label: 'Логистика' },
    { value: 'education', label: 'Образование' },
    { value: 'media', label: 'Дизайн и медиа' },
    { value: 'finance', label: 'Финансы' },
    { value: 'agro', label: 'Сельское хозяйство' },
    { value: 'template', label: 'Шаблон' },
    { value: 'tool', label: 'Инструмент' },
    { value: 'learning', label: 'Обучение' }
  ];
  const VALID_TAGS = new Set(TAG_OPTIONS.map(item => item.value));
  const ROLE_LABELS = new Map(ROLE_OPTIONS.map(item => [item.value, item.label]));
  const INDUSTRY_LABELS = new Map(INDUSTRY_OPTIONS.map(item => [item.value, item.label]));
  const TEXT_FIELDS = new Set(['roleOther', 'industryOther']);

  function getVisibleSteps(answers = {}) {
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) answers = {};
    if (!answers.role) return ['role', 'organization', 'industries', 'goals', 'experience'];
    const steps = ['role'];
    if (ORG_ROLES.has(answers.role)) {
      steps.push('organization');
      if (answers.organization && answers.organization !== 'none') steps.push('industries');
    }
    steps.push('goals');
    if (answers.role && answers.role !== 'developer') steps.push('experience');
    return steps;
  }

  function safeOtherText(value) {
    if (typeof value !== 'string') return false;
    const text = value.trim();
    if (text.length > 40 || /https?:\/\/|www\.|\b[a-z0-9][a-z0-9.-]*\.(?:com|net|org|ru|io|me|xyz|info|dev|app|рф)\b|[\w.+-]+@|(?:\+?\d[\s().-]*){7,}/i.test(text)) return false;
    return !/[\u0000-\u001f\u007f]/.test(text);
  }

  function validateAnswers(answers = {}) {
    const errors = [];
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return { valid: false, errors: ['ANSWERS_INVALID'] };
    const roleValues = new Set(ROLE_OPTIONS.map(item => item.value));
    const orgValues = new Set(ORG_OPTIONS.map(item => item.value));
    const industryValues = new Set(INDUSTRY_OPTIONS.map(item => item.value));
    const goalValues = new Set(GOAL_OPTIONS.map(item => item.value));
    const experienceValues = new Set(EXPERIENCE_OPTIONS.map(item => item.value));
    if (!roleValues.has(answers.role)) errors.push('ROLE_INVALID');
    for (const field of TEXT_FIELDS) if (answers[field] !== undefined && answers[field] !== '' && !safeOtherText(answers[field])) errors.push(`${field.toUpperCase()}_INVALID`);
    if (ORG_ROLES.has(answers.role)) {
      if (!orgValues.has(answers.organization)) errors.push('ORGANIZATION_INVALID');
      if (answers.organization !== 'none') {
        if (!Array.isArray(answers.industries) || answers.industries.length > 3 || answers.industries.some(value => !industryValues.has(value))) errors.push('INDUSTRIES_INVALID');
      } else if (Array.isArray(answers.industries) && answers.industries.length) errors.push('INDUSTRIES_NOT_APPLICABLE');
    } else if (answers.organization !== undefined || (Array.isArray(answers.industries) && answers.industries.length)) {
      errors.push('ORGANIZATION_NOT_APPLICABLE');
    }
    if (Array.isArray(answers.industries) && new Set(answers.industries).size !== answers.industries.length) errors.push('INDUSTRIES_DUPLICATE');
    if (!Array.isArray(answers.goals) || answers.goals.length < 1 || answers.goals.length > 2 || answers.goals.some(value => !goalValues.has(value))) errors.push('GOALS_INVALID');
    if (Array.isArray(answers.goals) && new Set(answers.goals).size !== answers.goals.length) errors.push('GOALS_DUPLICATE');
    if (answers.role !== 'developer' && !experienceValues.has(answers.experience)) errors.push('EXPERIENCE_INVALID');
    if (answers.experience !== undefined && !experienceValues.has(answers.experience)) errors.push('EXPERIENCE_INVALID');
    if (answers.manufacturingDetail !== undefined) {
      if (!Array.isArray(answers.manufacturingDetail) || answers.manufacturingDetail.length > 5 || answers.manufacturingDetail.some(value => !DETAILS.has(value))) errors.push('MANUFACTURING_DETAIL_INVALID');
      if (!(Array.isArray(answers.industries) && answers.industries.includes('manufacturing'))) errors.push('MANUFACTURING_DETAIL_NOT_APPLICABLE');
    }
    return { valid: errors.length === 0, errors };
  }

  function sanitizeAnswers(answers = {}) {
    const validation = validateAnswers(answers);
    if (!validation.valid) return null;
    const clean = { role: answers.role, goals: [...answers.goals] };
    if (ORG_ROLES.has(answers.role)) {
      clean.organization = answers.organization;
      clean.industries = Array.isArray(answers.industries) ? [...answers.industries] : [];
    }
    if (answers.role !== 'developer') clean.experience = answers.experience;
    for (const field of TEXT_FIELDS) if (typeof answers[field] === 'string') clean[field] = answers[field].trim().slice(0, 40);
    if (Array.isArray(answers.manufacturingDetail)) clean.manufacturingDetail = [...answers.manufacturingDetail];
    return clean;
  }

  function surveyPayload(answers = {}) {
    const clean = sanitizeAnswers(answers);
    if (!clean) return null;
    const payload = { role: clean.role, goals: clean.goals };
    if (clean.organization !== undefined) {
      payload.organization = clean.organization;
      payload.industries = clean.industries;
    }
    if (clean.experience !== undefined) payload.experience = clean.experience;
    return payload;
  }

  function suggestedTemplates(profile) {
    if (!profile) return [];
    const industries = new Set(profile.industries || []);
    if (profile.manufacturingDetail?.includes('sewing')) {
      return [{ id: 'clothing', title: 'Каталог одежды и инструкции для заказа', description: 'Витрина изделий и блок для ручного оформления заказов через ваши контакты; встроенной оплаты нет.' }];
    }
    if (industries.has('retail')) return [{ id: 'shop', title: 'Каталог магазина', description: 'Стартовая витрина с примерами категорий и карточек товаров.' }];
    if (industries.has('media')) return [{ id: 'portfolio', title: 'Портфолио работ', description: 'Страница для проектов, описаний и контактов.' }];
    if (industries.has('services') || industries.has('construction') || industries.has('logistics') || industries.has('agro')) {
      return [{ id: 'business', title: 'Сайт услуг или компании', description: 'Структура для описания предложения, преимуществ и контактов.' }];
    }
    if (profile.goals?.includes('site') || profile.role === 'founder' || profile.role === 'employee' || profile.role === 'worker') {
      return [{ id: 'business', title: 'Сайт-визитка', description: 'Готовая редактируемая основа для сайта компании.' }, { id: 'shop', title: 'Каталог магазина', description: 'Витрина с демонстрационными товарами.' }];
    }
    return [];
  }

  function personalize(profile) {
    const clean = sanitizeAnswers(profile);
    if (!clean) return null;
    const preferredTags = new Set();
    if (clean.role === 'developer') ['it', 'tool', 'template'].forEach(tag => preferredTags.add(tag));
    for (const industry of clean.industries || []) if (VALID_TAGS.has(industry)) preferredTags.add(industry);
    if (clean.goals.includes('learn') || clean.role === 'student') preferredTags.add('learning');
    if (clean.goals.includes('site') || clean.goals.includes('buy')) preferredTags.add('template');
    if (clean.goals.includes('sell')) preferredTags.add('tool');

    const lowExperience = ['none', 'basic'].includes(clean.experience);
    const businessRole = ['founder', 'employee', 'worker', 'freelancer'].includes(clean.role);
    let headline = 'Откройте проекты сообщества';
    let description = 'Ищите проекты и решения, а если захотите — настройте каталог под себя.';
    let primary = { label: 'Смотреть каталог', href: '#catalog' };
    const cards = [];

    if (clean.role === 'developer') {
      headline = 'Инструменты для разработчиков';
      description = 'Публикуйте проекты, изучайте код и запускайте многофайловые демо в редакторе.';
      primary = { label: 'Открыть редактор', href: 'editor.html' };
      cards.push({ title: 'Редактор проектов', description: 'Создавайте и публикуйте проекты с папками, файлами и предпросмотром.', href: 'editor.html', label: 'Открыть редактор' });
    } else if (businessRole && lowExperience) {
      headline = 'Сайт для вашего бизнеса';
      description = 'Выберите основу, заполните её своими материалами и при желании добавьте сайт в каталог.';
      primary = { label: 'Выбрать шаблон сайта', href: suggestedTemplates(clean)[0]?.id ? `editor.html#template=${suggestedTemplates(clean)[0].id}` : 'editor.html' };
      for (const template of suggestedTemplates(clean)) cards.push({ ...template, href: `editor.html#template=${template.id}`, label: 'Открыть шаблон' });
    } else if (businessRole) {
      headline = 'Проекты для вашей сферы';
      description = 'Сначала посмотрите решения по отрасли, затем создайте или опубликуйте свой проект.';
      primary = { label: 'Начать продавать', href: '#seller' };
      for (const template of suggestedTemplates(clean)) cards.push({ ...template, href: `editor.html#template=${template.id}`, label: 'Открыть шаблон' });
    }

    if (clean.goals.includes('sell') && primary.href !== '#seller') {
      cards.push({ title: 'Публикация своих проектов', description: 'Добавляйте проекты в редакторе или товары в кабинете продавца.', href: '#seller', label: 'Начать продавать' });
    }
    if (clean.goals.includes('hire')) cards.push({ title: 'Найти разработчика', description: 'Отдельный каталог услуг разработчиков пока не запущен.', href: '', label: 'Скоро' });
    if (clean.goals.includes('learn') || clean.role === 'student') {
      cards.push({ title: 'Начните с основ', description: 'В справке есть подсказки по редактору и публикации проектов.', href: 'pages/help.html', label: 'Открыть помощь' });
    }
    if (['user', 'student'].includes(clean.role) || clean.goals.includes('browse')) {
      headline = clean.role === 'student' ? 'Изучайте проекты в своём темпе' : 'Просто посмотреть';
      description = 'Поиск и каталог доступны без опроса и регистрации.';
      primary = { label: 'Найти проект', href: '#catalog' };
    }
    return {
      headline,
      description,
      primary,
      cards,
      preferredTags: [...preferredTags],
      roleLabel: ROLE_LABELS.get(clean.role) || 'Пользователь',
      industryLabels: (clean.industries || []).map(value => INDUSTRY_LABELS.get(value)).filter(Boolean),
      simpleLanguage: businessRole && lowExperience,
      compact: clean.role === 'user' || clean.goals.includes('browse')
    };
  }

  function rankCatalog(items, profile, sort = 'newest') {
    const source = Array.isArray(items) ? [...items] : [];
    const preferences = personalize(profile);
    if (!preferences || sort !== 'newest' || !preferences.preferredTags.length) return source;
    const priorities = new Map(preferences.preferredTags.map((tag, index) => [tag, preferences.preferredTags.length - index]));
    return source.map((item, index) => ({
      item,
      index,
      score: (Array.isArray(item.tags) ? item.tags : []).reduce((score, tag) => score + (priorities.get(tag) || 0), 0)
    })).sort((a, b) => b.score - a.score || a.index - b.index).map(({ item }) => item);
  }

  globalThis.DofetaProfile = {
    QUESTIONS,
    TAG_OPTIONS,
    getVisibleSteps,
    safeOtherText,
    validateAnswers,
    sanitizeAnswers,
    surveyPayload,
    suggestedTemplates,
    personalize,
    rankCatalog
  };
})();
