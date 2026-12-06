(() => {
  const MAX_FILES = 500, MAX_FILE_BYTES = 10 * 1024 * 1024, MAX_TOTAL_BYTES = 20 * 1024 * 1024;
  const MEDIA_MIME = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' });
  const TEXT_EXT = /\.(?:html?|css|m?js|json|txt|xml|svg|md|webmanifest|csv|ya?ml|toml|ini|sh|py|ts|jsx|tsx)$/i;
  const ignored = name => name.split('/').some(part => ['.git', 'node_modules', '.ds_store', 'thumbs.db', 'desktop.ini'].includes(part.toLowerCase()));
  const safePath = value => {
    if (typeof value !== 'string' || !value || value.length > 200 || value.includes('\0') || value.startsWith('/') || /^[a-z]:/i.test(value)) return false;
    const parts = value.replaceAll('\\', '/').split('/');
    return parts.length <= 12 && parts.every(part => part && part !== '.' && part !== '..');
  };
  const resolvePath = (from, ref) => {
    if (typeof ref !== 'string' || !ref) return null;
    let decoded;
    try { decoded = decodeURIComponent(ref); } catch { return null; }
    const clean = decoded.replaceAll('\\', '/').split(/[?#]/, 1)[0];
    if (!clean || clean.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(clean)) return null;
    const parts = (from || 'index.html').split('/').slice(0, -1);
    for (const part of clean.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) return null; parts.pop(); }
      else parts.push(part);
    }
    const resolved = parts.join('/');
    return safePath(resolved) ? resolved : null;
  };
  const ext = name => (String(name).match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const mime = name => ({
    html: 'text/html;charset=utf-8', htm: 'text/html;charset=utf-8',
    css: 'text/css;charset=utf-8', js: 'text/javascript;charset=utf-8', mjs: 'text/javascript;charset=utf-8',
    json: 'application/json;charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
    jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', ico: 'image/x-icon',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf'
  })[ext(name)] || 'application/octet-stream';
  const legacyDocument = (html, hasCss, hasJs) => {
    const links = `${hasCss ? '<link rel="stylesheet" href="style.css">' : ''}`;
    const scripts = `${hasJs ? '<script src="script.js"></script>' : ''}`;
    if (/<!doctype|<html[\s>]/i.test(html)) {
      let result = html;
      if (links && !/<link[^>]+href=["'](?:\.\/)?style\.css["']/i.test(result)) {
        if (/<\/head>/i.test(result)) result = result.replace(/<\/head>/i, `${links}</head>`);
        else if (/<html[\s>]/i.test(result)) result = result.replace(/<html([^>]*)>/i, `<html$1><head>${links}</head>`);
        else result = `<head>${links}</head>${result}`;
      }
      if (scripts && !/<script[^>]+src=["'](?:\.\/)?script\.js["']/i.test(result)) {
        if (/<\/body>/i.test(result)) result = result.replace(/<\/body>/i, `${scripts}</body>`);
        else if (/<\/html>/i.test(result)) result = result.replace(/<\/html>/i, `${scripts}</html>`);
        else result += scripts;
      }
      return result;
    }
    return `<!doctype html><html><head><meta charset="utf-8">${links}</head><body>${html}${scripts}</body></html>`;
  };
  const emptyProject = () => ({ id: null, name: 'Новый проект', desc: '', price: 0, entry: 'index.html', files: [] });
  function migrate(project = {}) {
    const existing = Array.isArray(project.files) && (
      project.files.some(file => typeof file?.path === 'string')
      || (project.files.length === 0 && safePath(project.entry))
    );
    let files;
    if (existing) {
      files = project.files.map(file => {
        const path = String(file.path || '');
        return file.type === 'text' || typeof file.content === 'string'
          ? { path, type: 'text', content: String(file.content ?? ''), size: Number(file.size) || new Blob([String(file.content ?? '')]).size }
          : { path, type: 'binary', url: String(file.url || ''), size: Number(file.size) || Math.floor((String(file.url || '').split(',', 2)[1] || '').length * 3 / 4) };
      });
    } else {
      const html = String(project.html ?? '');
      const css = String(project.css ?? ''), js = String(project.js ?? '');
      files = [{ path: 'index.html', type: 'text', content: legacyDocument(html, !!css, !!js) }];
      if (css) files.push({ path: 'style.css', type: 'text', content: css });
      if (js) files.push({ path: 'script.js', type: 'text', content: js });
      for (const file of Array.isArray(project.files) ? project.files : []) {
        const path = String(file.path ?? file.name ?? '');
        if (safePath(path)) files.push({ path, type: 'binary', url: String(file.url || ''), size: Number(file.size) || Math.floor((String(file.url || '').split(',', 2)[1] || '').length * 3 / 4) });
      }
    }
    const isHtml = file => file.type === 'text' && /\.html?$/i.test(file.path);
    const requestedEntry = safePath(project.entry)
      ? files.find(file => file.path.toLowerCase() === project.entry.toLowerCase() && isHtml(file))
      : null;
    const defaultEntry = requestedEntry
      || files.find(file => file.path.toLowerCase() === 'index.html' && isHtml(file))
      || files.find(isHtml);
    return {
      ...project,
      entry: defaultEntry?.path || (safePath(project.entry) ? project.entry : 'index.html'),
      files
    };
  }
  function textFile(path, content = '') { return { path, type: 'text', content, size: new Blob([content]).size }; }
  function readFile(file) {
    if (file.type === 'text') return Promise.resolve(new TextEncoder().encode(file.content || ''));
    const raw = String(file.url || '').split(',', 2)[1] || '';
    const binary = atob(raw), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return Promise.resolve(bytes);
  }
  window.DofetaVfs = { MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MEDIA_MIME, TEXT_EXT, ignored, safePath, resolvePath, mime, emptyProject, migrate, textFile, readFile };
})();
