(() => {
  const V = () => window.DofetaVfs;
  const external = value => /^(?:https?:|data:|blob:|#|\/\/|mailto:|tel:|javascript:|about:)/i.test(value.trim());
  const toBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  const dataUrl = (path, content) => `data:${V().mime(path)};base64,${toBase64(new TextEncoder().encode(content))}`;
  const rewriteCss = (source, from, blobs) => source.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (whole, quote, reference) => {
    const value = reference.trim();
    if (external(value)) return whole;
    const path = V().resolvePath(from, value), url = path && blobs.get(path.toLowerCase());
    return url ? `url("${url}")` : whole;
  }).replace(/(@import\s+)(["'])([^"']+)\2/gi, (whole, prefix, quote, reference) => {
    const url = external(reference) ? reference : V().resolvePath(from, reference);
    const blob = url && blobs.get(url.toLowerCase());
    return blob ? `${prefix}"${blob}"` : whole;
  });
  function moduleBundle(entryPath, files, sourceOverride) {
    const visited = new Map();
    const compile = (file, sourceOverride) => {
      const key = file.path.toLowerCase();
      if (visited.has(key)) return;
      visited.set(key, '');
      let source = sourceOverride ?? file.content;
      const imports = [];
      source = source.replace(/\bimport\s+([^;\n]*?)\s+from\s*(["'])([^"']+)\2\s*;?/g, (_, clause, quote, specifier) => {
        const path = V().resolvePath(file.path, specifier), dependency = path && files.get(path.toLowerCase());
        if (!dependency || dependency.type !== 'text' || !/\.(?:m?js)$/i.test(path)) throw new Error(`Не найден модуль ${specifier} (из ${file.path})`);
        compile(dependency);
        imports.push({ clause: clause.trim(), path });
        return '';
      });
      source = source.replace(/\bimport\s*(["'])([^"']+)\1\s*;?/g, (_, quote, specifier) => {
        const path = V().resolvePath(file.path, specifier), dependency = path && files.get(path.toLowerCase());
        if (!dependency || dependency.type !== 'text' || !/\.(?:m?js)$/i.test(path)) throw new Error(`Не найден модуль ${specifier} (из ${file.path})`);
        compile(dependency); imports.push({ clause: '', path }); return '';
      });
      const bindings = imports.map(({ clause, path }) => {
        if (!clause) return `__dofetaLoad(${JSON.stringify(path)});`;
        const sections = clause.split(',').map(part => part.trim());
        const lines = [];
        if (sections[0] && !sections[0].startsWith('{') && !sections[0].startsWith('*')) {
          lines.push(`const ${sections.shift()}=__dofetaLoad(${JSON.stringify(path)}).default;`);
        }
        for (const section of sections) {
          if (section.startsWith('{')) {
            const names = section.slice(1, section.lastIndexOf('}')).split(',').map(value => value.trim()).filter(Boolean)
              .map(value => value.includes(' as ') ? value.replace(/\s+as\s+/, ': ') : value).join(',');
            if (names) lines.push(`const {${names}}=__dofetaLoad(${JSON.stringify(path)});`);
          } else if (section.startsWith('* as ')) {
            lines.push(`const ${section.slice(5).trim()}=__dofetaLoad(${JSON.stringify(path)});`);
          }
        }
        return lines.join('');
      }).join('');
      const exported = [];
      source = source.replace(/\bexport\s*\{\s*([^}]+)\s*\}\s*from\s*(["'])([^"']+)\2\s*;?/g, (_, list, quote, specifier) => {
        const path = V().resolvePath(file.path, specifier), dependency = path && files.get(path.toLowerCase());
        if (!dependency || dependency.type !== 'text') throw new Error(`Не найден модуль ${specifier} (из ${file.path})`);
        compile(dependency);
        for (const part of list.split(',')) {
          const [original, alias] = part.trim().split(/\s+as\s+/);
          exported.push(`exports[${JSON.stringify(alias || original)}]=__dofetaLoad(${JSON.stringify(path)})[${JSON.stringify(original)}];`);
        }
        return '';
      });
      source = source.replace(/\bexport\s*\{\s*([^}]+)\s*\}\s*;?/g, (_, list) => {
        for (const part of list.split(',')) {
          const [original, alias] = part.trim().split(/\s+as\s+/);
          exported.push(`exports[${JSON.stringify(alias || original)}]=${original};`);
        }
        return '';
      });
      source = source.replace(/\bexport\s+(const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g, (_, kind, name) => {
        exported.push(`exports[${JSON.stringify(name)}]=${name};`);
        return `${kind} ${name}`;
      });
      source = source.replace(/\bexport\s+default\s+function\s+([A-Za-z_$][\w$]*)/g, (_, name) => {
        exported.push(`exports.default=${name};`); return `function ${name}`;
      });
      source = source.replace(/\bexport\s+default\s+class\s+([A-Za-z_$][\w$]*)/g, (_, name) => {
        exported.push(`exports.default=${name};`); return `class ${name}`;
      });
      source = source.replace(/\bexport\s+default\s+/g, 'exports.default=');
      visited.set(key, `function(exports,__dofetaLoad){${bindings}${source}\n${exported.join('')}}`);
    };
    const entry = files.get(entryPath.toLowerCase());
    if (!entry || entry.type !== 'text') throw new Error(`Не найден ES-модуль: ${entryPath}`);
    compile(entry, sourceOverride);
    const factories = [...visited].map(([key, code]) => `${JSON.stringify(key)}:${code}`).join(',');
    return `var __dofetaModules=Object.create(null),__dofetaFactories={${factories}};function __dofetaLoad(p){if(__dofetaModules[p])return __dofetaModules[p];var e=__dofetaModules[p]={};__dofetaFactories[p](e,__dofetaLoad);return e}__dofetaLoad(${JSON.stringify(entryPath.toLowerCase())});`;
  }
  const attrs = (element, names, from, blobs) => {
    for (const name of names) {
      const value = element.getAttribute(name);
      if (!value || external(value)) continue;
      const path = V().resolvePath(from, value), url = path && blobs.get(path.toLowerCase());
      if (url) element.setAttribute(name, url);
    }
  };
  const safeContactUrl = value => {
    try {
      const url = new URL(String(value).trim());
      return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
    } catch {
      return false;
    }
  };
  const appendProjectInfo = (document, project, files, blobs) => {
    const links = (Array.isArray(project.contactLinks) ? project.contactLinks : [])
      .filter(item => item && typeof item.label === 'string' && safeContactUrl(item.url));
    const gallery = (Array.isArray(project.gallery) ? project.gallery : [])
      .filter(item => item && typeof item.path === 'string' && files.has(item.path.toLowerCase()));
    if (!links.length && !gallery.length) return;
    const section = document.createElement('section');
    section.setAttribute('aria-label', 'Материалы и контакты проекта');
    section.style.cssText = 'box-sizing:border-box;border-top:1px solid #d5dbe3;margin:32px auto 0;padding:20px;max-width:1100px;font:inherit;color:inherit';
    const heading = document.createElement('h2');
    heading.textContent = 'Материалы и контакты';
    section.append(heading);
    if (gallery.length) {
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px';
      for (const item of gallery) {
        const file = files.get(item.path.toLowerCase()), mime = V().mime(item.path);
        const url = blobs.get(item.path.toLowerCase());
        if (!file || file.type !== 'binary' || !url || !/^(?:image\/(?:jpeg|png|gif|webp)|video\/(?:mp4|webm))$/.test(mime)) continue;
        const card = document.createElement('figure');
        card.style.cssText = 'margin:0;min-width:0';
        const media = document.createElement(mime.startsWith('video/') ? 'video' : 'img');
        media.src = url;
        if (media.tagName === 'VIDEO') { media.controls = true; media.preload = 'metadata'; }
        else media.alt = typeof item.caption === 'string' ? item.caption : '';
        media.style.cssText = 'display:block;width:100%;max-height:360px;object-fit:contain;background:#f3f4f6';
        card.append(media);
        if (typeof item.caption === 'string' && item.caption) {
          const caption = document.createElement('figcaption');
          caption.textContent = item.caption;
          card.append(caption);
        }
        grid.append(card);
      }
      if (grid.childElementCount) section.append(grid);
    }
    if (links.length) {
      const contactHeading = document.createElement('h3');
      contactHeading.textContent = 'Связаться';
      section.append(contactHeading);
      const list = document.createElement('div');
      for (const item of links) {
        const anchor = document.createElement('a');
        anchor.href = item.url;
        anchor.textContent = item.label;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.style.cssText = 'display:inline-block;margin:0 12px 8px 0';
        list.append(anchor);
      }
      section.append(list);
    }
    document.body.append(section);
  };
  async function createSite(project) {
    const p = V().migrate(project), entries = p.files || [], blobs = new Map();
    const files = new Map(entries.map(file => [file.path.toLowerCase(), file]));
    for (const file of entries) if (file.type === 'binary') {
      blobs.set(file.path.toLowerCase(), file.url);
    }
    for (const file of entries) if (file.type === 'text' && !/\.(?:css|html?)$/i.test(file.path) && !/\.(?:m?js)$/i.test(file.path)) {
      blobs.set(file.path.toLowerCase(), dataUrl(file.path, file.content));
    }
    for (const file of entries) if (file.type === 'text' && /\.(?:m?js)$/i.test(file.path)) {
      blobs.set(file.path.toLowerCase(), dataUrl(file.path, file.content));
    }
    for (const file of entries) if (file.type === 'text' && /\.css$/i.test(file.path)) {
      blobs.set(file.path.toLowerCase(), dataUrl(file.path, rewriteCss(file.content, file.path, blobs)));
    }
    const token = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const resolveTarget = (from, href) => {
      if (external(href)) return null;
      return V().resolvePath(from, href);
    };
    function page(entryPath) {
      const file = files.get(entryPath.toLowerCase());
      if (!file || file.type !== 'text' || !/\.html?$/i.test(entryPath)) throw new Error(`Не найдена HTML-страница: ${entryPath}`);
      const parser = new DOMParser(), parsed = parser.parseFromString(file.content, 'text/html');
      for (const link of parsed.querySelectorAll('link[href]')) {
        if (link.rel.toLowerCase() !== 'stylesheet') continue;
        const href = link.getAttribute('href');
        if (external(href)) continue;
        const cssPath = V().resolvePath(entryPath, href), cssFile = cssPath && files.get(cssPath.toLowerCase());
        if (!cssFile || cssFile.type !== 'text') continue;
        const style = parsed.createElement('style'); style.textContent = rewriteCss(cssFile.content, cssPath, blobs);
        link.replaceWith(style);
      }
      for (const node of parsed.querySelectorAll('[src], [poster], [data-src]')) {
        if (node.tagName !== 'SCRIPT') attrs(node, ['src', 'poster', 'data-src'], entryPath, blobs);
      }
      for (const node of parsed.querySelectorAll('[style]')) node.setAttribute('style', rewriteCss(node.getAttribute('style'), entryPath, blobs));
      for (const node of parsed.querySelectorAll('style')) node.textContent = rewriteCss(node.textContent, entryPath, blobs);
      for (const node of parsed.querySelectorAll('link[href]')) attrs(node, ['href'], entryPath, blobs);
      for (const node of parsed.querySelectorAll('script[src]')) {
        const original = node.getAttribute('src'), scriptPath = V().resolvePath(entryPath, original);
        const target = scriptPath && blobs.get(scriptPath.toLowerCase());
        if (target && node.type !== 'module') node.setAttribute('src', target);
        else if (node.type === 'module' && scriptPath) {
          node.removeAttribute('src'); node.removeAttribute('type');
          node.textContent = moduleBundle(scriptPath, files).replace(/<\/script/gi, '<\\/script');
        }
      }
      for (const node of parsed.querySelectorAll('script[type="module"]:not([src])')) {
        node.removeAttribute('type');
        node.textContent = moduleBundle(entryPath, files, node.textContent).replace(/<\/script/gi, '<\\/script');
      }
      appendProjectInfo(parsed, p, files, blobs);
      const base = parsed.createElement('base'); base.href = 'https://dofeta.invalid/' + entryPath.split('/').map(encodeURIComponent).join('/');
      parsed.head.prepend(base);
      const bridge = parsed.createElement('script');
      bridge.textContent = `document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.target&&a.target!=="_self")return;var h=a.getAttribute("href");if(!h||/^(?:https?:|data:|blob:|#|\\/\\/|mailto:|tel:|javascript:)/i.test(h))return;e.preventDefault();parent.postMessage({__dofeta:"${token}",from:"${entryPath}",href:h},"*")},true);`;
      parsed.body.append(bridge);
      return '<!doctype html>' + parsed.documentElement.outerHTML;
    }
    return { page, resolveTarget, entry: p.entry || 'index.html', files };
  }
  function launch(project, frame, onError = () => {}) {
    let site, closed = false;
    const show = path => { try { frame.srcdoc = site.page(path); } catch (error) { onError(error); } };
    const onMessage = event => {
      if (event.source !== frame.contentWindow || event.data?.__dofeta !== siteToken) return;
      const target = site.resolveTarget(event.data.from, event.data.href);
      if (target && site.files.has(target.toLowerCase())) show(target);
    };
    let siteToken;
    createSite(project).then(created => {
      if (closed) return;
      site = created;
      const bridgeScript = created.page(created.entry);
      const tokenMatch = bridgeScript.match(/__dofeta:"([^"]+)"/);
      siteToken = tokenMatch?.[1];
      window.addEventListener('message', onMessage);
      frame.srcdoc = bridgeScript;
    }).catch(onError);
    return () => {
      closed = true; window.removeEventListener('message', onMessage);
      frame.srcdoc = '';
    };
  }
  function singlePage(project) {
    const p = V().migrate(project), files = new Map(p.files.map(file => [file.path.toLowerCase(), file]));
    const entry = files.get(String(p.entry).toLowerCase());
    if (!entry || entry.type !== 'text') throw new Error('Не найдена главная HTML-страница');
    const document = new DOMParser().parseFromString(entry.content, 'text/html');
    const inlineUrl = async (value, from) => {
      if (external(value)) return value;
      const resolved = V().resolvePath(from, value), file = resolved && files.get(resolved.toLowerCase());
      if (!file) return value;
      if (file.type === 'binary') return file.url;
      const encoded = toBase64(new TextEncoder().encode(file.content || ''));
      return `data:${V().mime(file.path).split(';')[0]};base64,${encoded}`;
    };
    const inlineCss = async (source, from) => {
      const matches = [...source.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)];
      let output = source;
      for (const match of matches) {
        const url = await inlineUrl(match[2].trim(), from);
        output = output.replace(match[0], `url("${url}")`);
      }
      return output;
    };
    return (async () => {
      for (const link of [...document.querySelectorAll('link[rel=stylesheet][href]')]) {
        const href = link.getAttribute('href'), resolved = V().resolvePath(p.entry, href), file = resolved && files.get(resolved.toLowerCase());
        if (file?.type === 'text') {
          const style = document.createElement('style'); style.textContent = await inlineCss(file.content, resolved);
          link.replaceWith(style);
        }
      }
      for (const node of document.querySelectorAll('[src], [poster]')) {
        for (const attr of ['src', 'poster']) {
          if (node.hasAttribute(attr)) node.setAttribute(attr, await inlineUrl(node.getAttribute(attr), p.entry));
        }
      }
      for (const script of [...document.querySelectorAll('script[src]')]) {
        const resolved = V().resolvePath(p.entry, script.getAttribute('src')), file = resolved && files.get(resolved.toLowerCase());
        if (file?.type === 'text') { script.removeAttribute('src'); script.textContent = file.content; }
      }
      for (const style of document.querySelectorAll('style')) style.textContent = await inlineCss(style.textContent, p.entry);
      for (const node of document.querySelectorAll('[style]')) node.setAttribute('style', await inlineCss(node.getAttribute('style'), p.entry));
      return '<!doctype html>' + document.documentElement.outerHTML;
    })();
  }
  window.DofetaRunner = { createSite, launch, singlePage, compileModuleBundle: moduleBundle };
})();
