(() => {
  // Обычный запуск проекта: сервер отдаёт html/css/js/файлы, страница показывает их в sandbox-iframe.
  // Никаких приложений, подписей и ключей не требуется — запустить может любой посетитель.
  async function runDemo(projectId) {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/demo`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP_${response.status}`);
    return data;
  }

  window.DofetaRun = { runDemo };
  // Десктопная оболочка (если есть) может просить открыть проект по ссылке dofeta://launch/<id>.
  window.dofetaNative?.onLaunchProject?.(projectId => window.dispatchEvent(new CustomEvent('dofeta:launch-project', { detail: { projectId } })));
})();
