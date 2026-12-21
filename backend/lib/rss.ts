export type RssItem = {
  title: string;
  link: string;
  guid: string;
  pubDate: string | null;
  description: string;
  author: string | null;
};

export type RssFeed = {
  title: string;
  link: string;
  description: string;
  items: RssItem[];
};

function decode(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string) {
  const match = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return match ? decode(match[1]) : "";
}

function isoDate(value: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseRss(xml: string): RssFeed {
  const text = String(xml || "");
  if (!/<rss[\s>]|<feed[\s>]/i.test(text)) throw Error("Invalid RSS feed");
  const channel = text.match(/<channel[\s>][\s\S]*?<\/channel>/i)?.[0] || text;
  const items: RssItem[] = [];
  for (const block of channel.match(/<item[\s>][\s\S]*?<\/item>/gi) || []) {
    const title = tag(block, "title");
    const link = tag(block, "link") || tag(block, "guid");
    const guid = tag(block, "guid") || link || title;
    if (!guid) continue;
    items.push({
      title,
      link,
      guid,
      pubDate: isoDate(tag(block, "pubDate") || tag(block, "dc:date")),
      description: tag(block, "description") || tag(block, "content:encoded"),
      author: tag(block, "dc:creator") || tag(block, "author") || null,
    });
  }
  if (!items.length && !tag(channel, "title")) throw Error("RSS feed has no usable items");
  return {
    title: tag(channel, "title"),
    link: tag(channel, "link"),
    description: tag(channel, "description"),
    items,
  };
}
