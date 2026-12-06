import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('dofetaNative', {
  onLaunchProject: callback => ipcRenderer.on('dofeta:launch-project', (_event, projectId) => callback(projectId))
});
