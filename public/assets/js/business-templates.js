(() => {
  const definitions = {
    business: {
      name: 'Сайт-визитка',
      description: 'Редактируемая основа сайта компании.',
      tag: 'services',
      title: 'Ваш бизнес — просто и понятно',
      intro: 'Расскажите, чем вы помогаете клиентам, и добавьте удобный способ связи.',
      sections: [
        ['Что мы делаем', 'Опишите товары или услуги простыми словами.'],
        ['Почему выбирают нас', 'Добавьте факты, сроки и условия работы.'],
        ['Связаться', 'В редакторе добавьте свою ссылку для связи.']
      ]
    },
    shop: {
      name: 'Каталог магазина',
      description: 'Витрина с демонстрационными товарами для замены на свои.',
      tag: 'retail',
      title: 'Каталог вашего магазина',
      intro: 'Покажите ассортимент и объясните, как покупателям оформить заказ.',
      sections: [
        ['Товар 1', 'Добавьте фото, цену и описание.'],
        ['Товар 2', 'Замените этот пример своим товаром.'],
        ['Как заказать', 'Добавьте контакты и настоящие условия заказа.']
      ]
    },
    clothing: {
      name: 'Каталог одежды',
      description: 'Шаблон витрины одежды с местом для описания заказа и контактов.',
      tag: 'manufacturing',
      title: 'Одежда, созданная с заботой',
      intro: 'Покажите коллекцию, материалы и варианты индивидуального пошива.',
      sections: [
        ['Повседневная коллекция', 'Добавьте фотографии, размеры и материалы.'],
        ['Индивидуальный пошив', 'Опишите доступные варианты и сроки изготовления.'],
        ['Как оформить заказ', 'В редакторе добавьте ссылку на ваш магазин или мессенджер.']
      ]
    },
    portfolio: {
      name: 'Портфолио',
      description: 'Страница для примеров работ, описаний и контактов.',
      tag: 'media',
      title: 'Работы и проекты',
      intro: 'Расскажите о процессе и покажите результаты своей работы.',
      sections: [
        ['Проект 1', 'Опишите задачу и результат.'],
        ['Проект 2', 'Добавьте изображение и короткий рассказ.'],
        ['Контакты', 'В редакторе добавьте ссылку для связи.']
      ]
    }
  };

  const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const textFile = (filePath, content) => ({
    path: filePath,
    type: 'text',
    content,
    size: new Blob([content]).size
  });
  const list = () => Object.entries(definitions).map(([id, value]) => ({
    id,
    title: value.name,
    description: value.description
  }));
  const create = id => {
    const template = definitions[id];
    if (!template) return null;
    const sections = template.sections.map(([title, description], index) => `<article class="card"><span class="number">0${index + 1}</span><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></article>`).join('\n');
    const html = `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(template.title)}</title><link rel="stylesheet" href="css/style.css"></head>
<body><header><a class="brand" href="index.html">${escapeHtml(template.name)}</a><a href="#sections">Разделы</a></header>
<main><section class="hero"><p class="eyebrow">Редактируемый шаблон</p><h1>${escapeHtml(template.title)}</h1><p>${escapeHtml(template.intro)}</p><a class="button" href="#sections">Посмотреть разделы</a></section>
<section id="sections" class="cards">${sections}</section>
<footer><p>Это стартовая основа: замените тексты, добавьте изображения и реальные контакты перед публикацией.</p></footer></main>
<script src="js/app.js"></script></body></html>`;
    const css = `:root{color-scheme:light;--accent:#7658e8;--ink:#252332;--muted:#706d7c;--paper:#f6f4fb;--card:#fff}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 system-ui,sans-serif}header{display:flex;justify-content:space-between;align-items:center;padding:18px max(20px,calc((100% - 1040px)/2));background:var(--card);border-bottom:1px solid #e8e4f0}a{color:inherit;text-decoration:none}.brand{font-weight:800;color:var(--accent)}main{max-width:1040px;margin:auto;padding:28px 20px}.hero{padding:clamp(28px,6vw,72px);border-radius:24px;background:linear-gradient(130deg,#fff,#eae4ff);box-shadow:0 18px 50px #30205d12}.eyebrow,.number{color:var(--accent);font-weight:800}.hero h1{max-width:15ch;font-size:clamp(36px,7vw,68px);line-height:1.04;margin:12px 0}.hero p:not(.eyebrow){max-width:58ch;color:var(--muted)}.button{display:inline-block;margin-top:12px;padding:10px 16px;border-radius:12px;background:var(--accent);color:white;font-weight:700}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin:26px 0}.card{padding:22px;border:1px solid #e8e4f0;border-radius:18px;background:var(--card)}.card h2{margin:10px 0 4px;font-size:21px}.card p,footer{color:var(--muted)}footer{padding:18px 4px}@media(max-width:600px){header{padding:14px 18px}main{padding:20px 14px}.cards{grid-template-columns:1fr}}`;
    const js = `document.querySelectorAll('a[href^="#"]').forEach(link=>link.addEventListener('click',event=>{const target=document.querySelector(link.getAttribute('href'));if(target){event.preventDefault();target.scrollIntoView({behavior:'smooth'})}}));`;
    return {
      name: template.name,
      desc: template.description,
      price: 0,
      entry: 'index.html',
      tags: [template.tag, 'template'],
      files: [
        textFile('index.html', html),
        textFile('css/style.css', css),
        textFile('js/app.js', js)
      ],
      contactLinks: [],
      gallery: []
    };
  };
  globalThis.DofetaBusinessTemplates = { list, create };
})();
