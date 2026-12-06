(() => {
  // Один сайт для ПК и телефона. Тип устройства определяется по размеру экрана и обновляется
  // на лету (поворот телефона, изменение окна браузера). Результат: <html data-device="mobile|desktop">.
  const root = document.documentElement;
  const small = window.matchMedia('(max-width: 820px)');
  const phoneLandscape = window.matchMedia('(max-height: 480px) and (pointer: coarse)');
  const isMobile = () => small.matches || phoneLandscape.matches;

  const CSS = `
.dof-burger{display:none}
html[data-device="mobile"] body{-webkit-text-size-adjust:100%}
html[data-device="mobile"] header{flex-wrap:nowrap!important;flex-direction:row!important;align-items:center!important;justify-content:space-between!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;gap:10px}
html[data-device="mobile"] header>b,html[data-device="mobile"] header>.brand{margin-right:auto;white-space:nowrap}
html[data-device="mobile"] .dof-burger{display:inline-flex;flex-direction:column;justify-content:center;align-items:center;gap:5px;width:44px;height:44px;padding:0;margin-left:auto;border:1px solid currentColor;border-color:color-mix(in srgb,currentColor 25%,transparent);border-radius:10px;background:transparent;color:inherit;cursor:pointer;flex:none;-webkit-tap-highlight-color:transparent}
html[data-device="mobile"] .dof-burger i{display:block;width:22px;height:2px;border-radius:2px;background:currentColor;transition:transform .2s,opacity .2s}
html[data-device="mobile"] .dof-open .dof-burger i:nth-child(1){transform:translateY(7px) rotate(45deg)}
html[data-device="mobile"] .dof-open .dof-burger i:nth-child(2){opacity:0}
html[data-device="mobile"] .dof-open .dof-burger i:nth-child(3){transform:translateY(-7px) rotate(-45deg)}
html[data-device="mobile"] header>nav{position:fixed;top:0;right:0;bottom:0;width:min(82vw,320px);height:100dvh;margin:0;padding:max(70px,calc(env(safe-area-inset-top,0px) + 62px)) 14px 20px;display:flex;flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:8px;overflow-y:auto;background:var(--s,var(--panel,#161b22));border-left:1px solid var(--b,var(--line,#30363d));box-shadow:-12px 0 32px rgba(0,0,0,.35);transform:translateX(105%);visibility:hidden;transition:transform .25s ease,visibility 0s .25s;z-index:1001}
html[data-device="mobile"] .dof-open>nav{transform:none;visibility:visible;transition:transform .25s ease}
html[data-device="mobile"] header>nav .btn,html[data-device="mobile"] header>nav .navlink{width:100%;min-height:46px;justify-content:flex-start;font-size:16px;text-align:left}
html[data-device="mobile"] .dof-burger{position:relative;z-index:1002}
.dof-overlay{display:none}
html[data-device="mobile"] .dof-open>.dof-overlay{display:block;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1000}
html[data-device="mobile"].dof-lock,html[data-device="mobile"].dof-lock body{overflow:hidden}
html[data-device="mobile"] main{padding-left:12px;padding-right:12px}
html[data-device="mobile"] input,html[data-device="mobile"] textarea,html[data-device="mobile"] select{font-size:16px}
html[data-device="mobile"] .btn{min-height:40px}
html[data-device="mobile"] img,html[data-device="mobile"] video,html[data-device="mobile"] iframe{max-width:100%}
`;
  const style = document.createElement('style');
  style.id = 'dof-device-css';
  style.textContent = CSS;
  document.head.appendChild(style);

  function apply() { root.setAttribute('data-device', isMobile() ? 'mobile' : 'desktop'); if (!isMobile()) close(); }

  let header, burger, overlay;
  function open() { if (!header) return; header.classList.add('dof-open'); overlay.classList.add('on'); root.classList.add('dof-lock'); burger.setAttribute('aria-expanded', 'true'); }
  function close() { if (!header) return; header.classList.remove('dof-open'); overlay.classList.remove('on'); root.classList.remove('dof-lock'); burger.setAttribute('aria-expanded', 'false'); }

  function init() {
    header = document.querySelector('header');
    const nav = header && header.querySelector('nav');
    if (nav) {
      burger = document.createElement('button');
      burger.type = 'button';
      burger.className = 'dof-burger';
      burger.setAttribute('aria-label', 'Меню');
      burger.setAttribute('aria-expanded', 'false');
      burger.innerHTML = '<i></i><i></i><i></i>';
      header.insertBefore(burger, nav);
      overlay = document.createElement('div');
      overlay.className = 'dof-overlay';
      header.appendChild(overlay);
      burger.addEventListener('click', () => header.classList.contains('dof-open') ? close() : open());
      overlay.addEventListener('click', close);
      nav.addEventListener('click', e => { if (e.target.closest('a,button')) close(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    }
    apply();
  }

  apply();
  (small.addEventListener ? small.addEventListener.bind(small) : small.addListener.bind(small))('change', apply);
  (phoneLandscape.addEventListener ? phoneLandscape.addEventListener.bind(phoneLandscape) : phoneLandscape.addListener.bind(phoneLandscape))('change', apply);
  window.DofetaDevice = { isMobile };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
