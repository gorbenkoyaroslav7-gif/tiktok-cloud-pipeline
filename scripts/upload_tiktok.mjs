import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const metaPath = path.join(process.cwd(), 'out', 'meta.json');
if (!fs.existsSync(metaPath)) {
  console.error('out/meta.json not found. Run generate_episode.mjs first.');
  process.exit(1);
}
const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

// Persist rotated refresh_token back to GitHub Actions secret via pre-installed `gh` CLI
function saveRotatedRefreshToken(newRefreshToken) {
  if (!newRefreshToken) return;
  if (!process.env.GH_TOKEN || !process.env.GITHUB_REPOSITORY) {
    console.warn('GH_PAT secret is not set — cannot persist rotated TIKTOK_REFRESH_TOKEN automatically.');
    return;
  }
  try {
    execFileSync(
      'gh',
      ['secret', 'set', 'TIKTOK_REFRESH_TOKEN', '--repo', process.env.GITHUB_REPOSITORY],
      { input: newRefreshToken, stdio: ['pipe', 'inherit', 'inherit'] }
    );
    console.log('Saved rotated TIKTOK_REFRESH_TOKEN to GitHub Secrets.');
  } catch (err) {
    console.warn('Failed to save rotated TIKTOK_REFRESH_TOKEN:', err.message);
  }
}

// Prefer auto-refreshing token using refresh_token (valid 180 days, rotated on every use!)
async function getAccessToken() {
  const refreshToken = process.env.TIKTOK_REFRESH_TOKEN;
  const clientKey = process.env.TIKTOK_CLIENT_KEY;
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET;

  if (refreshToken && clientKey && clientSecret) {
    console.log('Refreshing TikTok access token via refresh_token...');
    const body = new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error(`Token refresh failed: ${JSON.stringify(data)}`);
    }
    if (data.refresh_token && data.refresh_token !== refreshToken) {
      saveRotatedRefreshToken(data.refresh_token);
    }
    return data.access_token;
  }

  return process.env.TIKTOK_ACCESS_TOKEN || '';
}

const token = await getAccessToken();

if (!token) {
  console.log('No TikTok token configured yet.');
  console.log(`Video is ready as a GitHub Actions artifact: ${meta.file}`);
  process.exit(0);
}

const videoBuffer = fs.readFileSync(meta.file);
const videoSize = videoBuffer.length;
const privacyLevel = process.env.TIKTOK_PRIVACY || 'SELF_ONLY';

async function initUpload(endpoint, payload) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, json: await res.json() };
}

const sourceInfo = {
  source: 'FILE_UPLOAD',
  video_size: videoSize,
  chunk_size: videoSize,
  total_chunk_count: 1,
};

// 1. Try Direct Post first
let mode = 'direct_post';
let init = await initUpload('https://open.tiktokapis.com/v2/post/publish/video/init/', {
  post_info: {
    title: meta.caption.slice(0, 2200),
    privacy_level: privacyLevel,
    disable_comment: false,
    disable_duet: false,
    disable_stitch: false,
  },
  source_info: sourceInfo,
});

// 2. Fallback to Inbox/Draft upload when app is unaudited on a public account
if (!init.ok && init.json?.error?.code === 'unaudited_client_can_only_post_to_private_accounts') {
  console.log('App is unaudited for public direct post — falling back to TikTok Inbox/Draft upload...');
  mode = 'inbox_draft';
  init = await initUpload('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
    source_info: sourceInfo,
  });
}

if (!init.ok || !init.json?.data?.upload_url) {
  console.error(`TikTok ${mode} init failed:`, JSON.stringify(init.json));
  process.exit(1);
}

// 3. Upload MP4 binary chunk
const uploadRes = await fetch(init.json.data.upload_url, {
  method: 'PUT',
  headers: {
    'Content-Type': 'video/mp4',
    'Content-Length': String(videoSize),
    'Content-Range': `bytes 0-${videoSize - 1}/${videoSize}`,
  },
  body: videoBuffer,
});

if (!uploadRes.ok) {
  console.error('TikTok binary upload failed:', uploadRes.status, await uploadRes.text());
  process.exit(1);
}

console.log(`Uploaded Day ${meta.day} to TikTok via ${mode}! publish_id=${init.json.data.publish_id}`);
if (mode === 'inbox_draft') {
  console.log(`Open TikTok app -> Inbox/Notifications -> tap the draft to post with caption: ${meta.caption}`);
}
