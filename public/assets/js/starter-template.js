(() => {
  const paths = [
    'index.html',
    'about.html',
    'css/style.css',
    'js/app.js',
    'js/quotes.js',
    'img/logo.svg',
    'img/hero.svg'
  ];

  async function create() {
    const files = await Promise.all(paths.map(async path => {
      const response = await fetch(`assets/starter/${path}`);
      if (!response.ok) throw new Error(`Не удалось загрузить шаблон ${path}: HTTP ${response.status}`);
      const content = await response.text();
      return { path, type: 'text', content, size: new Blob([content]).size };
    }));
    return { entry: 'index.html', files };
  }

  window.DofetaStarter = { create };
})();
