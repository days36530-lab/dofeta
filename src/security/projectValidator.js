import { config } from '../../config/index.js';
import { normalizeProjectPath, projectReference, resolveProjectAsset, resolveProjectPath, safeProjectPath } from '../lib/projectPaths.js';

const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_FILES = config.maxProjectFiles;
const MAX_FILE_BYTES = config.maxProjectFileBytes;
const MAX_TOTAL_ASSETS = config.maxProjectTotalBytes;
const MAX_CONTACT_LINKS = 10;
const MAX_GALLERY_ITEMS = 12;
const GALLERY_MIME_BY_EXTENSION = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['gif', 'image/gif'],
  ['webp', 'image/webp'], ['mp4', 'video/mp4'], ['webm', 'video/webm']
]);

function bytes(value) { return Buffer.byteLength(String(value ?? ''), 'utf8'); }
function validContactUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validateProjectPayload(project) {
  const errors = [];
  for (const field of ['html', 'css', 'js']) {
    const value = project?.[field] ?? '';
    if (typeof value !== 'string') errors.push(`${field.toUpperCase()}_MUST_BE_TEXT`);
    else if (bytes(value) > MAX_SOURCE_BYTES) errors.push(`${field.toUpperCase()}_TOO_LARGE`);
  }

  const files = Array.isArray(project?.files) ? project.files : [];
  if (files.length > MAX_FILES) errors.push('TOO_MANY_ASSETS');
  let total = 0;
  const names = new Set();
  const sources = new Map();
  const textPaths = new Set();
  for (const file of files) {
    const filePath = normalizeProjectPath(file?.path ?? file?.name);
    if (!safeProjectPath(filePath)) { errors.push(`UNSAFE_ASSET_NAME:${String(filePath ?? '')}`); continue; }
    const key = filePath.toLocaleLowerCase('en-US');
    if (names.has(key)) errors.push(`DUPLICATE_ASSET:${filePath}`);
    names.add(key);
    if (file?.type === 'text' || typeof file?.content === 'string') {
      if (typeof file.content !== 'string') { errors.push(`INVALID_TEXT_ASSET:${filePath}`); continue; }
      const size = bytes(file.content);
      if (size > MAX_FILE_BYTES) errors.push(`ASSET_TOO_LARGE:${filePath}`);
      total += size;
      sources.set(filePath, file.content);
      textPaths.add(key);
      continue;
    }
    const data = String(file?.url ?? '');
    const match = data.match(/^data:[\w.+/-]+(?:;charset=[\w-]+)?;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) { errors.push(`INVALID_ASSET_DATA:${filePath}`); continue; }
    const size = Buffer.from(match[1], 'base64').length;
    total += size;
    if (size === 0) errors.push(`EMPTY_ASSET:${filePath}`);
    if (size > MAX_FILE_BYTES) errors.push(`ASSET_TOO_LARGE:${filePath}`);
  }
  if (total > MAX_TOTAL_ASSETS) errors.push('ASSETS_TOTAL_TOO_LARGE');

  const contactLinks = project?.contactLinks ?? [];
  if (!Array.isArray(contactLinks) || contactLinks.length > MAX_CONTACT_LINKS) errors.push('INVALID_CONTACT_LINKS');
  else for (const link of contactLinks) {
    if (!link || typeof link.label !== 'string' || !link.label.trim() || link.label.length > 60 || !validContactUrl(link.url)) {
      errors.push('INVALID_CONTACT_LINK');
    }
  }

  const gallery = project?.gallery ?? [];
  if (!Array.isArray(gallery) || gallery.length > MAX_GALLERY_ITEMS) errors.push('INVALID_PROJECT_GALLERY');
  else {
    const galleryPaths = new Set();
    for (const item of gallery) {
      const filePath = normalizeProjectPath(item?.path);
      if (!safeProjectPath(filePath)) { errors.push(`INVALID_GALLERY_PATH:${String(filePath ?? '')}`); continue; }
      const key = filePath.toLocaleLowerCase('en-US');
      if (galleryPaths.has(key)) errors.push(`DUPLICATE_GALLERY_ITEM:${filePath}`);
      galleryPaths.add(key);
      if (typeof item.caption !== 'string' || item.caption.length > 300) errors.push(`INVALID_GALLERY_CAPTION:${filePath}`);
      const file = files.find(candidate => normalizeProjectPath(candidate?.path ?? candidate?.name)?.toLocaleLowerCase('en-US') === key);
      const extension = filePath.split('.').pop()?.toLowerCase();
      const isBinary = file && file.type !== 'text' && typeof file.content !== 'string';
      if (!isBinary || !GALLERY_MIME_BY_EXTENSION.has(extension)) errors.push(`INVALID_GALLERY_ASSET:${filePath}`);
    }
  }

  const fileMap = new Map([...names].map(name => [name, true]));
  const checkReferences = (sourcePath, source) => {
    const refs = [];
    for (const match of source.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) refs.push(match[1]);
    for (const match of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) refs.push(match[1].trim());
    for (const match of source.matchAll(/\b(?:import|export)\s+(?:[^'"]*?\s+from\s*)?["']([^"']+)["']/g)) refs.push(match[1]);
    for (const ref of refs) {
      if (!projectReference(ref)) continue;
      const resolvedPath = resolveProjectPath(sourcePath, ref);
      if (!resolvedPath) { errors.push(`UNSAFE_LOCAL_REFERENCE:${ref}`); continue; }
      const asset = resolveProjectAsset(sourcePath, ref, fileMap);
      if (!asset && /\.(?:html?|css|m?js|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|mp4|webm|json)$/i.test(resolvedPath)) {
        errors.push(`MISSING_LOCAL_ASSET:${resolvedPath}`);
      }
    }
  };
  for (const [sourcePath, source] of sources) checkReferences(sourcePath, source);
  if (sources.size === 0) {
    checkReferences('index.html', `${project?.html ?? ''}\n${project?.css ?? ''}\n${project?.js ?? ''}`);
  }
  if (project?.entry !== undefined && (!safeProjectPath(project.entry) || !/\.html?$/i.test(project.entry))) errors.push('UNSAFE_ENTRY_PATH');
  else if (project?.entry) {
    const key = normalizeProjectPath(String(project.entry)).toLocaleLowerCase('en-US');
    if (!fileMap.has(key)) errors.push('ENTRY_NOT_FOUND');
    else if (!textPaths.has(key)) errors.push('ENTRY_NOT_HTML');
  }
  return { valid: errors.length === 0, errors, filesCount: files.length, totalAssetBytes: total };
}
