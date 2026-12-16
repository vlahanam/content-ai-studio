import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractMedia, isInstagramMedia } from '../media.mjs';
import { parseInstagramLink } from '../public/instagram.js';

const photo = 'https://scontent.cdninstagram.com/photo.jpg';
const video = 'https://instagram.fhan18-1.fna.fbcdn.net/video.mp4';
const post = parseInstagramLink('https://www.instagram.com/p/example/');

test('normalizes supported paths and strips tracking parameters', () => {
  assert.deepEqual(parseInstagramLink('instagram.com/creator/reel/a_Z-0/?igsh=tracking'), {
    type: 'reel', id: 'a_Z-0', url: 'https://www.instagram.com/reel/a_Z-0/'
  });
  assert.equal(parseInstagramLink('https://m.instagram.com/stories/creator/123/').id, '123');
  assert.equal(parseInstagramLink('https://instagram.com/share/reel/ABC').type, 'share');
  assert.equal(parseInstagramLink('https://instagram.com/tv/ABC/').type, 'tv');
  assert.equal(parseInstagramLink('https://instagram.com/creator/'), null);
  assert.equal(parseInstagramLink('https://instagram.com.example.com/p/ABC/'), null);
  assert.equal(parseInstagramLink('https://user@instagram.com/p/ABC/'), null);
  assert.equal(isInstagramMedia('https://cdninstagram.com.example.com/photo.jpg'), false);
});

test('a legacy post link can resolve to a creator-scoped Reel', () => {
  assert.deepEqual(extractMedia(`
    <meta property="og:url" content="https://www.instagram.com/creator/reel/example/">
    <meta property="og:video" content="${video}">
    <meta property="og:video:width" content="720">
    <meta property="og:video:height" content="1280">
    <meta property="og:image" content="${photo}">
  `, post), [{ type: 'video', url: video, width: 720, height: 1280 }]);
});

test('returns matching album items and skips missing video files and unrelated posts', () => {
  const data = { posts: [
    { code: 'example', carousel_media: [
      { image_versions2: { candidates: [{ url: photo, width: 1080, height: 1350 }] } },
      { media_type: 2, video_versions: [{ url: video }] },
      { media_type: 2, display_url: photo }
    ] },
    { code: 'other', display_url: 'https://scontent.cdninstagram.com/other.jpg' }
  ] };
  assert.deepEqual(extractMedia(`<script type="application/json">${JSON.stringify(data)}</script>`, post), [
    { type: 'image', url: photo, width: 1080, height: 1350 }, { type: 'video', url: video }
  ]);
});

test('does not offer a video thumbnail or media from a different post', () => {
  const link = parseInstagramLink('https://www.instagram.com/reel/example/');
  assert.deepEqual(extractMedia(`
    <link rel="canonical" href="${link.url}">
    <meta property="og:image" content="${photo}">
  `, link), []);
  assert.deepEqual(extractMedia(`
    <meta property="og:url" content="https://www.instagram.com/p/different/">
    <meta property="og:image" content="${photo}">
  `, post), []);
});
