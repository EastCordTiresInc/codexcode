const jpeg = require('jpeg-js');

const IMAGE_PATTERN = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const CACHE_MS = 10 * 60 * 1000;
const MAX_FOLDERS = 6;
const MAX_IMAGES = 300;
const MAX_FOLDER_REQUESTS = 40;
const MAX_PAGES = 8;
const folderCache = new Map();
const folderLoads = new Map();

function dropboxSharedFolderUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch (error) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!/^(www\.)?dropbox\.com$/i.test(parsed.hostname)) return null;
  if (!/^\/(scl\/fo|sh)\//.test(parsed.pathname)) return null;
  parsed.hash = '';
  return parsed.toString();
}

function sharedFolderParts(link) {
  const url = new URL(link);
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] !== 'scl' || parts[1] !== 'fo' || !parts[2] || !parts[3]) return null;
  return {
    linkKey: parts[2],
    secureHash: parts[3],
    subPath: decodeURIComponent(parts.slice(4).join('/')),
    rlkey: url.searchParams.get('rlkey') || '',
  };
}

function shrinkPhoto(name, bytes) {
  if (!/\.jpe?g$/i.test(name) || bytes.length < 700000) return bytes;
  try {
    const decoded = jpeg.decode(bytes, { maxResolutionInMP: 48, useTArray: true });
    const scale = Math.min(1, 1400 / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const source = decoded.data;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(decoded.height - 1, Math.floor(y / scale));
      for (let x = 0; x < width; x += 1) {
        const sourceX = Math.min(decoded.width - 1, Math.floor(x / scale));
        const from = (sourceY * decoded.width + sourceX) * 4;
        const to = (y * width + x) * 4;
        data[to] = source[from];
        data[to + 1] = source[from + 1];
        data[to + 2] = source[from + 2];
        data[to + 3] = 255;
      }
    }
    return Buffer.from(jpeg.encode({ data, width, height }, 72).data);
  } catch (error) {
    return bytes;
  }
}

function sharedFileUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || ''), 'https://www.dropbox.com');
  } catch (error) {
    return '';
  }
  if (parsed.protocol !== 'https:') return '';
  if (!/^(www\.)?dropbox\.com$/i.test(parsed.hostname)) return '';
  if (!/^\/scl\/(fo|fi)\//.test(parsed.pathname)) return '';
  parsed.hash = '';
  return parsed.toString();
}

function previewUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || ''));
  } catch (error) {
    return '';
  }
  if (parsed.protocol !== 'https:') return '';
  if (!parsed.hostname.endsWith('.previews.dropboxusercontent.com')) return '';
  if (!parsed.pathname.startsWith('/p/thumb/')) return '';
  return parsed.toString();
}

async function openDropboxSession(link) {
  const response = await fetch(link, {
    headers: { 'User-Agent': 'EastCordTires/1.0' },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`Dropbox returned ${response.status}.`);
  }
  const cookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [];
  const pairs = cookies.map((cookie) => cookie.split(';')[0]).filter(Boolean);
  const csrf = pairs.find((cookie) => cookie.startsWith('__Host-js_csrf='));
  if (!csrf) {
    throw new Error('Dropbox did not accept the shared folder.');
  }
  return {
    cookie: pairs.join('; '),
    token: decodeURIComponent(csrf.slice('__Host-js_csrf='.length)),
  };
}

async function listFolder(session, folder, secureHash, subPath, voucher = '') {
  const body = new URLSearchParams({
    is_xhr: 'true',
    t: session.token,
    link_key: folder.linkKey,
    link_type: 'c',
    secure_hash: secureHash,
    sub_path: subPath,
    rlkey: folder.rlkey,
  });
  if (voucher) body.set('voucher', voucher);
  const response = await fetch('https://www.dropbox.com/list_shared_link_folder_entries', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Cookie: session.cookie,
      'User-Agent': 'EastCordTires/1.0',
    },
    body,
  });
  if (!response.ok) {
    throw new Error(`Dropbox folder list returned ${response.status}.`);
  }
  return response.json();
}

function uniquePhotoName(seen, name) {
  const safe = String(name || 'photo').replace(/[\\/]/g, '-');
  if (!seen.has(safe)) {
    seen.add(safe);
    return safe;
  }
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  let count = 2;
  while (seen.has(`${base}-${count}${ext}`)) count += 1;
  const unique = `${base}-${count}${ext}`;
  seen.add(unique);
  return unique;
}

async function listFolderEntries(session, folder, secureHash, subPath) {
  const entries = [];
  let voucher = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await listFolder(session, folder, secureHash, subPath, voucher);
    entries.push(...(Array.isArray(data.entries) ? data.entries : []));
    if (!data.has_more_entries || !data.next_request_voucher) break;
    voucher = data.next_request_voucher;
  }
  return entries;
}

async function collectPhotos(session, folder) {
  const images = [];
  const seen = new Set();
  let requests = 0;

  async function walk(secureHash, subPath) {
    if (images.length >= MAX_IMAGES || requests >= MAX_FOLDER_REQUESTS) return;
    requests += 1;
    const entries = await listFolderEntries(session, folder, secureHash, subPath);
    const folders = [];

    entries.forEach((entry) => {
      if (entry?.is_dir) {
        folders.push(entry);
        return;
      }
      if (images.length >= MAX_IMAGES) return;
      const filename = String(entry?.filename || '');
      const thumb = previewUrl(entry?.thumbnail_url_tmpl);
      const heic = /\.(heic|heif)$/i.test(filename);
      const fileUrl = heic ? '' : sharedFileUrl(entry?.href);
      if (!IMAGE_PATTERN.test(filename) || (!thumb && !fileUrl)) return;
      const name = uniquePhotoName(seen, heic ? filename.replace(/\.(heic|heif)$/i, '.jpeg') : filename);
      images.push({
        name,
        thumb,
        fileUrl,
        contentType: /\.png$/i.test(name) ? 'image/png' : 'image/jpeg',
      });
    });

    for (const entry of folders) {
      if (images.length >= MAX_IMAGES || requests >= MAX_FOLDER_REQUESTS) return;
      let child;
      try {
        child = new URL(entry.href, 'https://www.dropbox.com');
      } catch (error) {
        continue;
      }
      const parts = child.pathname.split('/').filter(Boolean);
      if (parts[2] !== folder.linkKey || !parts[3]) continue;
      await walk(parts[3], decodeURIComponent(parts.slice(4).join('/')));
    }
  }

  await walk(folder.secureHash, folder.subPath);
  return images;
}

function rememberFolder(link, images) {
  folderCache.set(link, { expires: Date.now() + CACHE_MS, images });
  while (folderCache.size > MAX_FOLDERS) {
    folderCache.delete(folderCache.keys().next().value);
  }
  return images;
}

async function listDropboxPhotos(link) {
  const cached = folderCache.get(link);
  if (cached && cached.expires > Date.now()) return cached.images;
  if (folderLoads.has(link)) return folderLoads.get(link);

  const folder = sharedFolderParts(link);
  if (!folder) {
    throw new Error('Dropbox did not accept the shared folder.');
  }

  const load = openDropboxSession(link)
    .then((session) => collectPhotos(session, folder))
    .then((images) => rememberFolder(link, images))
    .finally(() => folderLoads.delete(link));
  folderLoads.set(link, load);
  return load;
}

function imageBytes(bytes, type) {
  if (/^image\//i.test(type)) return bytes;
  if (bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return bytes;
  if (bytes.length > 4 && bytes[0] === 0x89 && bytes[1] === 0x50) return bytes;
  if (bytes.length > 6 && bytes.subarray(0, 4).toString() === 'RIFF') return bytes;
  if (bytes.length > 3 && bytes.subarray(0, 3).toString() === 'GIF') return bytes;
  return null;
}

function allowedPhotoHost(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch (error) {
    return false;
  }
  return parsed.protocol === 'https:'
    && (/^(www\.)?dropbox\.com$/i.test(parsed.hostname) || parsed.hostname.endsWith('.dropboxusercontent.com'));
}

async function downloadPhoto(image) {
  if (image.fileUrl) {
    const download = new URL(image.fileUrl);
    download.searchParams.set('dl', '1');
    const response = await fetch(download, {
      headers: { 'User-Agent': 'EastCordTires/1.0' },
      redirect: 'follow',
    });
    const length = Number(response.headers.get('content-length') || 0);
    if (response.ok && allowedPhotoHost(response.url) && length <= 15000000) {
      const bytes = imageBytes(Buffer.from(await response.arrayBuffer()), response.headers.get('content-type') || '');
      if (bytes) return bytes;
    } else {
      await response.body?.cancel();
    }
  }
  if (!image.thumb) return null;
  const response = await fetch(image.thumb, {
    headers: { 'User-Agent': 'EastCordTires/1.0' },
  });
  if (!response.ok || !allowedPhotoHost(response.url)) return null;
  return Buffer.from(await response.arrayBuffer());
}

async function readDropboxPhoto(link, name) {
  const images = await listDropboxPhotos(link);
  const image = images.find((item) => item.name === name);
  if (!image) return null;
  const bytes = await downloadPhoto(image);
  if (!bytes || bytes.length < 32) return null;
  return {
    name: image.name,
    contentType: image.contentType,
    bytes: shrinkPhoto(image.name, bytes),
  };
}

module.exports = {
  dropboxSharedFolderUrl,
  listDropboxPhotos,
  readDropboxPhoto,
};
