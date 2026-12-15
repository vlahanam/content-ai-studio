import { parseDocument } from 'htmlparser2';
import { parseInstagramLink } from './public/instagram.js';

export function isInstagramMedia(value) {
  try {
    const { protocol, hostname, port, username, password } = new URL(value);
    return protocol === 'https:' && !port && !username && !password
      && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(hostname);
  } catch {
    return false;
  }
}

function mediaItem(node) {
  const video = node.video_url ?? node.video_versions?.[0]?.url;
  if (isInstagramMedia(video)) return { type: 'video', url: video };
  if (node.is_video || node.media_type === 2 || node.__typename === 'GraphVideo' || video) return null;

  const image = node.display_url ?? node.display_src ?? node.image_versions2?.candidates?.[0]?.url;
  return isInstagramMedia(image) ? { type: 'image', url: image } : null;
}

function matchingItems(node, link) {
  const matches = link.type === 'stories'
    ? String(node.pk ?? node.id ?? '').split('_')[0] === link.id
    : (node.shortcode ?? node.code) === link.id;
  if (!matches) return [];

  const album = node.carousel_media ?? node.edge_sidecar_to_children?.edges?.map((edge) => edge?.node);
  if (Array.isArray(album)) return album.filter(Boolean).map(mediaItem).filter(Boolean);
  const item = mediaItem(node);
  return item ? [item] : [];
}

function mediaFromJson(scripts, link) {
  let best = [];
  for (const script of scripts) {
    let root;
    try {
      root = JSON.parse(script);
    } catch {
      continue;
    }

    const pending = [root];
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      const items = matchingItems(node, link);
      if (items.length > best.length || (items.length && items.length === best.length && items[0].type === 'video')) {
        best = items;
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') pending.push(value);
      }
    }
  }
  return [...new Map(best.map((item) => [item.url, item])).values()].slice(0, 20);
}

export function extractMedia(html, link) {
  const document = parseDocument(html);
  const meta = new Map();
  const scripts = [];
  let canonical;
  const pending = [document];

  while (pending.length) {
    const node = pending.pop();
    if (node.name === 'meta') {
      const { property, name, content } = node.attribs;
      if ((property || name) && content) meta.set(property || name, content);
    }
    if (node.name === 'link' && node.attribs.rel === 'canonical') canonical = node.attribs.href;
    if (node.name === 'script' && node.attribs.type === 'application/json') {
      scripts.push(node.children.map((child) => child.data ?? '').join(''));
    }
    if (node.children) {
      for (let index = node.children.length - 1; index >= 0; index--) pending.push(node.children[index]);
    }
  }

  const items = mediaFromJson(scripts, link);
  if (items.length) return items;

  const page = parseInstagramLink(meta.get('og:url') ?? canonical);
  const posts = ['p', 'reel', 'tv'];
  const sameType = page?.type === link.type || (posts.includes(page?.type) && posts.includes(link.type));
  if (page?.id !== link.id || !sameType) return [];

  const video = meta.get('og:video:secure_url') ?? meta.get('og:video:url') ?? meta.get('og:video');
  if (isInstagramMedia(video)) return [{ type: 'video', url: video }];

  const expectsVideo = video || ['reel', 'tv'].includes(link.type) || /video/i.test(meta.get('og:type') ?? '');
  const image = meta.get('og:image:secure_url') ?? meta.get('og:image');
  return !expectsVideo && isInstagramMedia(image) ? [{ type: 'image', url: image }] : [];
}
