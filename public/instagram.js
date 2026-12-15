const instagramHosts = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const postPath = /^\/(?:[\w.]{1,30}\/)?(p|reel|reels|tv)\/([\w-]{1,80})\/?$/;
const storyPath = /^\/stories\/([\w.]{1,30})\/(\d{1,30})\/?$/;
const sharePath = /^\/share\/(?:p\/|reel\/)?([\w-]{1,80})\/?$/;

export function parseInstagramLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const input = value.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : `https://${input}`);
    if (!['https:', 'http:'].includes(url.protocol) || !instagramHosts.has(url.hostname)
        || url.username || url.password || url.port) return null;
    const share = url.pathname.match(sharePath);
    if (share) return { type: 'share', id: share[1], url: `https://www.instagram.com${url.pathname}` };
    const post = url.pathname.match(postPath);
    if (post) {
      const [, section, id] = post;
      const type = section === 'reels' ? 'reel' : section;
      return { type, id, url: `https://www.instagram.com/${type}/${id}/` };
    }
    const story = url.pathname.match(storyPath);
    if (story) {
      const [, account, id] = story;
      return { type: 'stories', id, url: `https://www.instagram.com/stories/${account}/${id}/` };
    }
  } catch {
    return null;
  }
  return null;
}
