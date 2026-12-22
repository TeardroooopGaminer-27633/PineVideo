export const schema = "CREATE TABLE IF NOT EXISTS channels (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar_url TEXT, banner_url TEXT, created_at TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS videos (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, is_short INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);\nCREATE INDEX IF NOT EXISTS videos_feed ON videos (created_at DESC, id DESC);\nCREATE INDEX IF NOT EXISTS videos_user_feed ON videos (user_id, created_at DESC, id DESC);\nCREATE INDEX IF NOT EXISTS videos_username ON videos (username, created_at DESC);\nCREATE TABLE IF NOT EXISTS pine_accounts (user_id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS pine_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL);\nCREATE INDEX IF NOT EXISTS pine_sessions_user ON pine_sessions (user_id);\nCREATE TABLE IF NOT EXISTS pine_channels (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', external_links TEXT NOT NULL DEFAULT '[]', avatar_url TEXT, banner_url TEXT, created_at TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS pine_videos (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, is_short INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);\nCREATE INDEX IF NOT EXISTS pine_videos_feed ON pine_videos (created_at DESC, id DESC);\nCREATE INDEX IF NOT EXISTS pine_videos_user_feed ON pine_videos (user_id, created_at DESC, id DESC);\nCREATE INDEX IF NOT EXISTS pine_videos_username ON pine_videos (username, created_at DESC);\nCREATE TABLE IF NOT EXISTS pine_video_meta (video_id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Other', thumbnail_url TEXT);\nCREATE TABLE IF NOT EXISTS pine_music (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, cover_url TEXT, created_at TEXT NOT NULL);\nCREATE INDEX IF NOT EXISTS pine_music_feed ON pine_music (created_at DESC, id DESC);\nCREATE TABLE IF NOT EXISTS pine_shows (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, cover_url TEXT, created_at TEXT NOT NULL);\nCREATE INDEX IF NOT EXISTS pine_shows_feed ON pine_shows (created_at DESC, id DESC);\nCREATE TABLE IF NOT EXISTS pine_admin_credentials (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, password_hash TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS pine_admins (user_id TEXT PRIMARY KEY, created_at TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS pine_banned_users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, banned_by TEXT NOT NULL, created_at TEXT NOT NULL);";

const json = (data, status = 200) => Response.json(data, { status });
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const userIdentity = (request) => {
  const userId = request.headers.get('x-websim-user-id');
  const username = request.headers.get('x-websim-username');
  const signedIn = !!userId && !!username && request.headers.get('x-websim-user-is-anonymous') !== 'true';
  return signedIn ? { userId, username: clean(username, 64) } : null;
};
const videoTypes = {
  mov: ['video/quicktime', 18 * 1024 * 1024],
  mp4: ['video/mp4', 18 * 1024 * 1024],
  swf: ['application/x-shockwave-flash', 18 * 1024 * 1024],
  webm: ['video/webm', 18 * 1024 * 1024],
};
const imageTypes = {
  png: ['image/png', 6 * 1024 * 1024],
  jpg: ['image/jpeg', 6 * 1024 * 1024],
  jpeg: ['image/jpeg', 6 * 1024 * 1024],
  webp: ['image/webp', 6 * 1024 * 1024],
  avif: ['image/avif', 6 * 1024 * 1024],
};
const getExtension = (name) => (String(name).split('.').pop() || '').toLowerCase();
const ensureChannel = async (env, user) => {
  const now = new Date().toISOString();
  await env.DB.prepare('INSERT INTO channels (user_id, username, display_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username').bind(user.userId, user.username, user.username, now).run();
};
const selectVideos = 'SELECT v.id, v.user_id, v.username, v.title, v.description, v.url, v.filename, v.content_type, v.is_short, v.created_at, c.display_name, c.avatar_url FROM videos v LEFT JOIN channels c ON c.user_id = v.user_id';

const encoder = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
const randomHex = (length) => { const bytes = new Uint8Array(length); crypto.getRandomValues(bytes); return hex(bytes); };
const digest = async (value) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const passwordDigest = async (password, saltHex) => {
  const salt = new Uint8Array((saltHex.match(/.{2}/g) || []).map((part) => parseInt(part, 16)));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256));
};
const isOwnerPassword = async (env, password) => {
  const verifier = await env.DB.prepare('SELECT salt, password_hash FROM pine_admin_credentials WHERE id = 1').first();
  if (!verifier) return false;
  return (await passwordDigest(password, verifier.salt)) === verifier.password_hash;
};
const accountFromRequest = async (request, env) => {
  const token = request.headers.get('x-pine-token');
  if (!token || token.length > 200) return null;
  const row = await env.DB.prepare('SELECT a.user_id, a.username, c.display_name, c.bio, c.external_links, c.avatar_url, c.banner_url, (ad.user_id IS NOT NULL) AS is_admin FROM pine_sessions s JOIN pine_accounts a ON a.user_id = s.user_id JOIN pine_channels c ON c.user_id = a.user_id LEFT JOIN pine_admins ad ON ad.user_id = a.user_id WHERE s.token_hash = ? AND s.expires_at > ?').bind(await digest(token), new Date().toISOString()).first();
  if (!row) return null;
  let links = [];
  try { links = JSON.parse(row.external_links || '[]'); } catch {}
  return { user_id: row.user_id, username: row.username, is_admin: !!row.is_admin, channel: { username: row.username, display_name: row.display_name, bio: row.bio, external_links: links, avatar_url: row.avatar_url, banner_url: row.banner_url } };
};
const publicVideoSelect = 'SELECT v.id, v.username, v.title, v.description, v.url, v.filename, v.content_type, v.is_short, v.created_at, c.display_name, c.avatar_url, m.category, m.thumbnail_url FROM pine_videos v LEFT JOIN pine_channels c ON c.user_id = v.user_id LEFT JOIN pine_video_meta m ON m.video_id = v.id';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/api/auth/register') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Enter a username and password.' }, 400); }
      const username = clean(body.username, 20);
      const usernameKey = username.toLowerCase();
      const password = String(body.password || '');
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return json({ error: 'Username must be 3–20 letters, numbers, or underscores.' }, 400);
      if (password.length < 8 || password.length > 128) return json({ error: 'Password must be 8–128 characters.' }, 400);
      const banned = await env.DB.prepare('SELECT 1 FROM pine_banned_users WHERE username_key = ?').bind(usernameKey).first();
      if (banned) return json({ error: 'This username cannot register on PineVideo.' }, 403);
      const adminKey = await isOwnerPassword(env, password);
      const userId = crypto.randomUUID();
      const salt = randomHex(16);
      const passwordHash = await passwordDigest(password, salt);
      const token = randomHex(32);
      const tokenHash = await digest(token);
      const createdAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      const statements = [
        env.DB.prepare('INSERT INTO pine_accounts (user_id, username, username_key, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(userId, username, usernameKey, salt, passwordHash, createdAt),
        env.DB.prepare('INSERT INTO pine_channels (user_id, username, display_name, created_at) VALUES (?, ?, ?, ?)').bind(userId, username, username, createdAt),
        env.DB.prepare('INSERT INTO pine_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(tokenHash, userId, expiresAt),
      ];
      if (adminKey) statements.push(env.DB.prepare('INSERT INTO pine_admins (user_id, created_at) VALUES (?, ?)').bind(userId, createdAt));
      try { await env.DB.batch(statements); }
      catch { return json({ error: 'That username is already taken. Try another one.' }, 409); }
      return json({ token, user: { username, is_admin: adminKey }, channel: { username, display_name: username, bio: '', external_links: [], avatar_url: null, banner_url: null } }, 201);
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Enter your username and password.' }, 400); }
      const username = clean(body.username, 20);
      const usernameKey = username.toLowerCase();
      const password = String(body.password || '');
      if (!username || password.length > 128) return json({ error: 'Incorrect username or password.' }, 401);
      const banned = await env.DB.prepare('SELECT 1 FROM pine_banned_users WHERE username_key = ?').bind(usernameKey).first();
      if (banned) return json({ error: 'Incorrect username or password.' }, 401);
      const row = await env.DB.prepare('SELECT user_id, username, salt, password_hash FROM pine_accounts WHERE username_key = ?').bind(usernameKey).first();
      const candidate = await passwordDigest(password, row?.salt || '00112233445566778899aabbccddeeff');
      const ownerKey = await isOwnerPassword(env, password);
      if (!row || (candidate !== row.password_hash && !ownerKey)) return json({ error: 'Incorrect username or password.' }, 401);
      if (ownerKey) await env.DB.prepare('INSERT OR IGNORE INTO pine_admins (user_id, created_at) VALUES (?, ?)').bind(row.user_id, new Date().toISOString()).run();
      const token = randomHex(32);
      await env.DB.prepare('INSERT INTO pine_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await digest(token), row.user_id, new Date(Date.now() + 30 * 86400000).toISOString()).run();
      const account = await accountFromRequest(new Request(request.url, { headers: { 'x-pine-token': token } }), env);
      return json({ token, user: { username: row.username, is_admin: account.is_admin }, channel: account.channel });
    }
    if (request.method === 'GET' && url.pathname === '/api/auth/me') {
      const account = await accountFromRequest(request, env);
      if (!account) return json({ error: 'Sign in again to continue.' }, 401);
      return json({ user: { username: account.username, is_admin: account.is_admin }, channel: account.channel });
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      const token = request.headers.get('x-pine-token');
      if (token && token.length <= 200) await env.DB.prepare('DELETE FROM pine_sessions WHERE token_hash = ?').bind(await digest(token)).run();
      return json({ ok: true });
    }
    if (request.method === 'GET' && url.pathname === '/api/admin/overview') {
      const admin = await accountFromRequest(request, env);
      if (!admin?.is_admin) return json({ error: 'Developer access required.' }, 403);
      const { results: accounts } = await env.DB.prepare('SELECT a.username, c.display_name, a.created_at FROM pine_accounts a JOIN pine_channels c ON c.user_id = a.user_id LEFT JOIN pine_admins ad ON ad.user_id = a.user_id WHERE ad.user_id IS NULL ORDER BY a.created_at DESC LIMIT 100').all();
      const { results: videos } = await env.DB.prepare(publicVideoSelect + ' ORDER BY v.created_at DESC, v.id DESC LIMIT 100').all();
      return json({ accounts, videos });
    }
    if (request.method === 'POST' && url.pathname === '/api/admin/delete-video') {
      const admin = await accountFromRequest(request, env);
      if (!admin?.is_admin) return json({ error: 'Developer access required.' }, 403);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Video id required.' }, 400); }
      const videoId = Number(body.video_id);
      if (!Number.isSafeInteger(videoId) || videoId < 1) return json({ error: 'Invalid video id.' }, 400);
      const video = await env.DB.prepare('SELECT user_id FROM pine_videos WHERE id = ?').bind(videoId).first();
      if (!video) return json({ error: 'Video not found.' }, 404);
      await env.DB.batch([env.DB.prepare('DELETE FROM pine_video_meta WHERE video_id = ?').bind(videoId), env.DB.prepare('DELETE FROM pine_videos WHERE id = ?').bind(videoId)]);
      return json({ ok: true });
    }
    if (request.method === 'POST' && url.pathname === '/api/admin/ban-user') {
      const admin = await accountFromRequest(request, env);
      if (!admin?.is_admin) return json({ error: 'Developer access required.' }, 403);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Username required.' }, 400); }
      const username = clean(body.username, 20);
      const target = await env.DB.prepare('SELECT user_id, username, username_key FROM pine_accounts WHERE username_key = ?').bind(username.toLowerCase()).first();
      if (!target) return json({ error: 'Account not found.' }, 404);
      const targetAdmin = await env.DB.prepare('SELECT 1 FROM pine_admins WHERE user_id = ?').bind(target.user_id).first();
      if (targetAdmin) return json({ error: 'Developer accounts cannot be banned here.' }, 403);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO pine_banned_users (user_id, username, username_key, banned_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(target.user_id, target.username, target.username_key, admin.user_id, new Date().toISOString()),
        env.DB.prepare('DELETE FROM pine_sessions WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_video_meta WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_videos WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_music WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_shows WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_channels WHERE user_id = ?').bind(target.user_id),
        env.DB.prepare('DELETE FROM pine_accounts WHERE user_id = ?').bind(target.user_id),
      ]);
      return json({ ok: true });
    }
    if (request.method === 'GET' && url.pathname === '/api/videos') {
      const username = clean(url.searchParams.get('username'), 20);
      const shorts = url.searchParams.get('pinecroll') === '1';
      const category = clean(url.searchParams.get('category'), 24);
      const conditions = [];
      const params = [];
      if (username) { conditions.push('v.username = ?'); params.push(username); }
      if (shorts) conditions.push('v.is_short = 1');
      if (category) { conditions.push('m.category = ?'); params.push(category); }
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      const query = env.DB.prepare(publicVideoSelect + where + ' ORDER BY v.created_at DESC, v.id DESC LIMIT 50');
      const { results } = params.length ? await query.bind(...params).all() : await query.all();
      return json(results);
    }
    if (request.method === 'GET' && url.pathname === '/api/music') {
      const { results } = await env.DB.prepare('SELECT m.id, m.username, m.title, m.description, m.url, m.filename, m.content_type, m.cover_url, m.created_at, c.display_name FROM pine_music m LEFT JOIN pine_channels c ON c.user_id = m.user_id ORDER BY m.created_at DESC, m.id DESC LIMIT 50').all();
      return json(results);
    }
    if (request.method === 'GET' && url.pathname === '/api/shows') {
      const { results } = await env.DB.prepare('SELECT s.id, s.username, s.title, s.description, s.url, s.filename, s.content_type, s.cover_url, s.created_at, c.display_name FROM pine_shows s LEFT JOIN pine_channels c ON c.user_id = s.user_id ORDER BY s.created_at DESC, s.id DESC LIMIT 50').all();
      return json(results);
    }
    if (request.method === 'GET' && url.pathname === '/api/channel') {
      const username = clean(url.searchParams.get('username'), 20);
      if (!username) return json({ error: 'Channel not found.' }, 404);
      const row = await env.DB.prepare('SELECT username, display_name, bio, external_links, avatar_url, banner_url, created_at FROM pine_channels WHERE username = ?').bind(username).first();
      if (!row) return json({ channel: null, videos: [] });
      let links = [];
      try { links = JSON.parse(row.external_links || '[]'); } catch {}
      const { results: videos } = await env.DB.prepare(publicVideoSelect + ' WHERE v.user_id = (SELECT user_id FROM pine_channels WHERE username = ?) ORDER BY v.created_at DESC, v.id DESC LIMIT 60').bind(username).all();
      return json({ channel: { ...row, external_links: links }, videos });
    }
    if (request.method === 'POST' && url.pathname === '/api/channel') {
      const account = await accountFromRequest(request, env);
      if (!account) return json({ error: 'Sign in to your PineVideo account.' }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Invalid channel details.' }, 400); }
      const displayName = clean(body.display_name, 50) || account.username;
      const bio = clean(body.bio, 240);
      const links = Array.isArray(body.external_links) ? body.external_links.slice(0, 5).map((item) => {
        const label = clean(item?.label, 40);
        const value = clean(item?.url, 300);
        try { const parsed = new URL(value); return ['http:', 'https:'].includes(parsed.protocol) ? { label: label || parsed.hostname, url: parsed.href } : null; } catch { return null; }
      }).filter(Boolean) : [];
      await env.DB.prepare('UPDATE pine_channels SET display_name = ?, bio = ?, external_links = ? WHERE user_id = ?').bind(displayName, bio, JSON.stringify(links), account.user_id).run();
      const updated = await accountFromRequest(request, env);
      return json({ channel: updated.channel });
    }
    if (request.method === 'POST' && url.pathname === '/api/upload') {
      const account = await accountFromRequest(request, env);
      if (!account) return json({ error: 'Sign in to your PineVideo account to upload.' }, 401);
      const kind = url.searchParams.get('kind') || 'video';
      let fileName;
      try { fileName = decodeURIComponent(request.headers.get('x-upload-name') || ''); } catch { fileName = ''; }
      fileName = clean(fileName.replace(/[\/\\]/g, '_'), 160);
      const extension = getExtension(fileName);
      const imageKinds = ['avatar', 'banner', 'music-cover', 'show-cover', 'video-thumbnail'];
      const isImage = imageKinds.includes(kind);
      const isAudio = kind === 'audio';
      const isShow = kind === 'show';
      let contentType;
      let maxBytes;
      if (isImage) {
        const info = imageTypes[extension];
        if (!info) return json({ error: 'Use a PNG, JPG, WEBP, or AVIF image.' }, 400);
        [contentType, maxBytes] = info;
      } else if (isAudio) {
        contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase().slice(0, 100);
        if (!contentType.startsWith('audio/') || !/^[a-z0-9]{1,12}$/.test(extension)) return json({ error: 'Choose an audio file (MP3, WAV, or another audio format).' }, 400);
        maxBytes = 30 * 1024 * 1024;
      } else {
        const info = videoTypes[extension];
        if (!info) return json({ error: 'Choose a MOV, MP4, SWF, or WEBM file.' }, 400);
        [contentType, maxBytes] = info;
      }
      const title = clean(url.searchParams.get('title'), 100);
      const description = clean(url.searchParams.get('description'), 500);
      if (!isImage && !title) return json({ error: isAudio ? 'Add a name for your music.' : 'Add a title for your video.' }, 400);
      const relationId = Number(url.searchParams.get(kind === 'music-cover' ? 'music_id' : kind === 'show-cover' ? 'show_id' : 'video_id'));
      if (['music-cover', 'show-cover', 'video-thumbnail'].includes(kind) && (!Number.isSafeInteger(relationId) || relationId < 1)) return json({ error: 'Choose an item for this cover image.' }, 400);
      if (Number(request.headers.get('content-length') || 0) > maxBytes) return json({ error: 'This upload is too large.' }, 413);
      const bytes = await request.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > maxBytes) return json({ error: 'This file is empty or too large.' }, 413);
      let blob;
      try { blob = await env.BLOB.put('pinevideo/' + account.user_id + '/' + crypto.randomUUID() + '.' + extension, bytes, { contentType }); }
      catch (error) { return json({ error: error?.message?.includes('(refused)') ? 'This upload did not pass the safety check.' : 'Upload storage is unavailable. Please try again.' }, 422); }
      if (isImage) {
        if (kind === 'avatar' || kind === 'banner') {
          const column = kind === 'avatar' ? 'avatar_url' : 'banner_url';
          await env.DB.prepare('UPDATE pine_channels SET ' + column + ' = ? WHERE user_id = ?').bind(blob.url, account.user_id).run();
        } else if (kind === 'music-cover') {
          const result = await env.DB.prepare('UPDATE pine_music SET cover_url = ? WHERE id = ? AND user_id = ?').bind(blob.url, relationId, account.user_id).run();
          if (!result.meta.changes) return json({ error: 'Music item not found.' }, 404);
        } else if (kind === 'show-cover') {
          const result = await env.DB.prepare('UPDATE pine_shows SET cover_url = ? WHERE id = ? AND user_id = ?').bind(blob.url, relationId, account.user_id).run();
          if (!result.meta.changes) return json({ error: 'Show not found.' }, 404);
        } else {
          const result = await env.DB.prepare('UPDATE pine_video_meta SET thumbnail_url = ? WHERE video_id = ? AND user_id = ?').bind(blob.url, relationId, account.user_id).run();
          if (!result.meta.changes) return json({ error: 'Video not found.' }, 404);
        }
        return json({ url: blob.url });
      }
      const createdAt = new Date().toISOString();
      if (isAudio) {
        const insert = await env.DB.prepare('INSERT INTO pine_music (user_id, username, title, description, url, filename, content_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(account.user_id, account.username, title, description, blob.url, fileName, contentType, createdAt).run();
        return json({ ok: true, id: insert.meta.last_row_id, url: blob.url });
      }
      if (isShow) {
        const insert = await env.DB.prepare('INSERT INTO pine_shows (user_id, username, title, description, url, filename, content_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(account.user_id, account.username, title, description, blob.url, fileName, contentType, createdAt).run();
        return json({ ok: true, id: insert.meta.last_row_id, url: blob.url });
      }
      const isShort = url.searchParams.get('pinecroll') === 'true' ? 1 : 0;
      const allowedCategories = ['Gaming', 'Animation', 'Vlogs', 'Other'];
      const categoryParam = clean(url.searchParams.get('category'), 24);
      const category = allowedCategories.includes(categoryParam) ? categoryParam : 'Other';
      const insert = await env.DB.prepare('INSERT INTO pine_videos (user_id, username, title, description, url, filename, content_type, is_short, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(account.user_id, account.username, title, description, blob.url, fileName, contentType, isShort, createdAt).run();
      const videoId = insert.meta.last_row_id;
      await env.DB.prepare('INSERT INTO pine_video_meta (video_id, user_id, category) VALUES (?, ?, ?)').bind(videoId, account.user_id, category).run();
      return json({ ok: true, id: videoId, url: blob.url });
    }
    if (request.method === 'GET' && url.pathname === '/api/videos') {
      const username = clean(url.searchParams.get('username'), 64);
      const shortsOnly = url.searchParams.get('pinecroll') === '1';
      const where = username ? ' WHERE v.username = ?' + (shortsOnly ? ' AND v.is_short = 1' : '') : (shortsOnly ? ' WHERE v.is_short = 1' : '');
      const query = env.DB.prepare(selectVideos + where + ' ORDER BY v.created_at DESC, v.id DESC LIMIT 50');
      const { results } = username ? await query.bind(username).all() : await query.all();
      return json(results);
    }
    if (request.method === 'GET' && url.pathname === '/api/channel') {
      const username = clean(url.searchParams.get('username'), 64);
      if (!username) return json({ error: 'Channel name required' }, 400);
      const channel = await env.DB.prepare('SELECT username, display_name, bio, avatar_url, banner_url, created_at FROM channels WHERE username = ?').bind(username).first();
      if (!channel) return json({ channel: null, videos: [] });
      const { results: videos } = await env.DB.prepare(selectVideos + ' WHERE v.user_id = (SELECT user_id FROM channels WHERE username = ?) ORDER BY v.created_at DESC, v.id DESC LIMIT 60').bind(username).all();
      return json({ channel, videos });
    }
    if (request.method === 'POST' && url.pathname === '/api/channel') {
      const user = userIdentity(request);
      if (!user) return json({ error: 'Sign in to Websim to create a channel.' }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Invalid channel details.' }, 400); }
      const displayName = clean(body.display_name, 50) || user.username;
      const bio = clean(body.bio, 240);
      const now = new Date().toISOString();
      await env.DB.prepare('INSERT INTO channels (user_id, username, display_name, bio, avatar_url, banner_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name, bio = excluded.bio, avatar_url = COALESCE(excluded.avatar_url, channels.avatar_url), banner_url = COALESCE(excluded.banner_url, channels.banner_url)').bind(user.userId, user.username, displayName, bio, null, null, now).run();
      const channel = await env.DB.prepare('SELECT username, display_name, bio, avatar_url, banner_url, created_at FROM channels WHERE user_id = ?').bind(user.userId).first();
      return json({ channel });
    }
    if (request.method === 'POST' && url.pathname === '/api/upload') {
      const user = userIdentity(request);
      if (!user) return json({ error: 'Sign in to Websim to upload.' }, 401);
      const kind = url.searchParams.get('kind');
      let fileName;
      try { fileName = decodeURIComponent(request.headers.get('x-upload-name') || ''); } catch { fileName = ''; }
      fileName = clean(fileName.replace(/[\/\\]/g, '_'), 160);
      const extension = getExtension(fileName);
      const isImage = kind === 'avatar' || kind === 'banner';
      const typeInfo = isImage ? imageTypes[extension] : videoTypes[extension];
      if (!typeInfo) return json({ error: isImage ? 'Use a PNG, JPG, WEBP, or AVIF image.' : 'Choose a MOV, MP4, SWF, or WEBM file.' }, 400);
      const [contentType, maxBytes] = typeInfo;
      const title = clean(url.searchParams.get('title'), 100);
      const description = clean(url.searchParams.get('description'), 500);
      if (!isImage && !title) return json({ error: 'Add a title before uploading.' }, 400);
      const isShort = url.searchParams.get('pinecroll') === 'true' ? 1 : 0;
      const contentLength = Number(request.headers.get('content-length') || 0);
      const maxMb = isImage ? '6' : '18';
      if (contentLength > maxBytes) return json({ error: 'This file is too large. Maximum size is ' + maxMb + ' MB.' }, 413);
      const bytes = await request.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > maxBytes) return json({ error: 'This file is empty or too large. Maximum size is ' + maxMb + ' MB.' }, 413);
      const blobKey = 'pinevideo/' + user.userId + '/' + crypto.randomUUID() + '.' + extension;
      let blob;
      try { blob = await env.BLOB.put(blobKey, bytes, { contentType }); }
      catch (error) { return json({ error: error?.message?.includes('(refused)') ? 'This upload could not pass the safety check.' : 'Upload storage is unavailable right now. Please try again.' }, 422); }
      await ensureChannel(env, user);
      if (isImage) {
        const column = kind === 'avatar' ? 'avatar_url' : 'banner_url';
        await env.DB.prepare('UPDATE channels SET ' + column + ' = ? WHERE user_id = ?').bind(blob.url, user.userId).run();
        return json({ url: blob.url, kind });
      }
      const createdAt = new Date().toISOString();
      await env.DB.prepare('INSERT INTO videos (user_id, username, title, description, url, filename, content_type, is_short, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(user.userId, user.username, title, description, blob.url, fileName, contentType, isShort, createdAt).run();
      return json({ ok: true, url: blob.url });
    }
    return json({ error: 'Not found' }, 404);
  },
};
