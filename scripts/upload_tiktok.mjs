import fs from 'node:fs';
import path from 'node:path';

const token = process.env.TIKTOK_ACCESS_TOKEN;
const metaPath = path.join(process.cwd(), 'out', 'meta.json');

if (!fs.existsSync(metaPath)) {
  console.error('out/meta.json not found. Run generate_episode.mjs first.');
  process.exit(1);
}

const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));

if (!token) {
  console.log('TIKTOK_ACCESS_TOKEN is not configured yet.');
  console.log(`Video is ready as a GitHub Actions artifact: ${meta.file}`);
  console.log(`Suggested caption: ${meta.caption}`);
  console.log('Add repository secret TIKTOK_ACCESS_TOKEN (TikTok Content Posting API v2) to enable automatic publishing.');
  process.exit(0);
}

const videoBuffer = fs.readFileSync(meta.file);
const videoSize = videoBuffer.length;

// 1. Initialize direct post via TikTok Content Posting API v2
const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json; charset=UTF-8',
  },
  body: JSON.stringify({
    post_info: {
      title: meta.caption.slice(0, 2200),
      privacy_level: 'PUBLIC_TO_EVERYONE',
      disable_comment: false,
      disable_duet: false,
      disable_stitch: false,
    },
    source_info: {
      source: 'FILE_UPLOAD',
      video_size: videoSize,
      chunk_size: videoSize,
      total_chunk_count: 1,
    },
  }),
});

const initJson = await initRes.json();
if (!initRes.ok || !initJson?.data?.upload_url) {
  console.error('TikTok init failed:', JSON.stringify(initJson));
  process.exit(1);
}

// 2. Upload MP4 binary chunk
const uploadRes = await fetch(initJson.data.upload_url, {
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

console.log(`Published Day ${meta.day} to TikTok! publish_id=${initJson.data.publish_id}`);
