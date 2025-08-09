import axios from "axios";
import * as cheerio from "cheerio";
import { URL } from "url";

export async function getJobs(query: string): Promise<string> {
  const options = {
    method: "GET",
    url: "https://jsearch.p.rapidapi.com/search",
    params: {
      query: query,
      page: "1",
      num_pages: "1",
      country: "us",
      date_posted: "all",
    },
    headers: {
      //please don't use it for personal use
      "x-rapidapi-key": "4436ba9676mshe3c94a72128f67cp10d48bjsnf82fbeeabebb",
      "x-rapidapi-host": "jsearch.p.rapidapi.com",
    },
  };

  try {
    const response = await axios.request(options);
    const data = response.data as any;
    const items: any[] = data?.data ?? [];
    if (!Array.isArray(items) || items.length === 0) {
      return `No results found for "${query}"`;
    }
    const lines = items.slice(0, 10).map((j) => {
      const title = j.job_title ?? "Untitled";
      const company = j.employer_name ?? "Unknown company";
      const location =
        j.job_city && j.job_state
          ? `${j.job_city}, ${j.job_state}`
          : j.job_city ?? j.job_state ?? j.job_country ?? "";
      const type = j.job_employment_type ?? "";
      const apply =
        j.job_apply_link ??
        j.job_apply_links?.[0] ??
        j.job_offer_expiration_datetime ??
        "";
      return `${title} — ${company}${location ? " — " + location : ""}${
        type ? " — " + type : ""
      }${apply ? "\n" + apply : ""}`;
    });
    return lines.join("\n\n");
  } catch (error: any) {
    const message = error?.response?.data
      ? JSON.stringify(error.response.data)
      : error?.message ?? String(error);
    return `Failed to fetch jobs: ${message}`;
  }
}

type PageSummary = {
  url: string;
  title: string;
  description: string;
  headings: string[];
  wordCount: number;
  links: string[];
  imagesMissingAlt: number;
  hasH1: boolean;
  hasMetaDescription: boolean;
};

function normalizeUrl(raw: string, base: string): string | null {
  try {
    const resolved = new URL(raw, base);
    if (!["http:", "https:"].includes(resolved.protocol)) return null;
    return resolved.toString().replace(/#.*$/, "");
  } catch {
    return null;
  }
}

function isHtmlCandidate(u: string): boolean {
  const badSchemes = ["mailto:", "tel:", "javascript:"];
  if (badSchemes.some((s) => u.startsWith(s))) return false;
  const lower = u.toLowerCase();
  const badExts = [
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".webp",
    ".css",
    ".js",
    ".ico",
    ".xml",
    ".json",
    ".zip",
    ".gz",
    ".mp4",
    ".mp3",
    ".mov",
    ".avi",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
  ];
  if (badExts.some((e) => lower.endsWith(e))) return false;
  return true;
}

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const res = await axios.get<string>(url, {
      timeout: 20000,
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "stask-site-auditor/1.0 (+https://bun.sh)",
      },
      responseType: "text",
      maxRedirects: 5,
      validateStatus: (s) => s >= 200 && s < 400,
    });
    return res.data;
  } catch {
    return null;
  }
}

function extractSummary(html: string, pageUrl: string): PageSummary {
  const $ = cheerio.load(html);
  const title = ($("title").first().text() || "").trim();
  const metaDesc = ($('meta[name="description"]').attr("content") || "").trim();
  const h1 = $("h1").first().text().trim();
  const headings = [] as string[];
  $("h1,h2,h3").each((_, el) => {
    const t = $(el).text().trim().replace(/\s+/g, " ");
    if (t) headings.push(t);
  });
  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;
  const links = [] as string[];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    if (href) links.push(href);
  });
  let imagesMissingAlt = 0;
  $("img").each((_, el) => {
    const alt = $(el).attr("alt");
    if (!alt || !alt.trim()) imagesMissingAlt += 1;
  });
  return {
    url: pageUrl,
    title,
    description: metaDesc,
    headings: headings.slice(0, 20),
    wordCount,
    links,
    imagesMissingAlt,
    hasH1: h1.length > 0,
    hasMetaDescription: metaDesc.length > 0,
  };
}

async function crawlSite(
  startUrl: string,
  maxPages: number = 8
): Promise<PageSummary[]> {
  const start = new URL(startUrl);
  const originHost = start.host;
  const queue: string[] = [start.toString()];
  const seen = new Set<string>();
  const summaries: PageSummary[] = [];
  while (queue.length && summaries.length < maxPages) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const html = await fetchHtml(current);
    if (!html) continue;
    const summary = extractSummary(html, current);
    summaries.push(summary);
    const $ = cheerio.load(html);
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") || "";
      const normalized = normalizeUrl(href, current);
      if (!normalized) return;
      if (!isHtmlCandidate(normalized)) return;
      try {
        const u = new URL(normalized);
        if (u.host !== originHost) return;
        if (
          !seen.has(normalized) &&
          queue.length + summaries.length < maxPages * 3
        )
          queue.push(normalized);
      } catch {}
    });
  }
  return summaries;
}

function buildAuditPrompt(
  targetUrl: string,
  pages: PageSummary[]
): { system: string; user: string } {
  const header = `Review the website at ${targetUrl} as if you are evaluating a profile for job-seeking purposes. Provide prioritized, concrete improvements to help the owner stand out to employers and recruiters, get more interviews, and land higher-level jobs. Focus on areas such as project presentation, code quality, technical depth, clarity of skills, relevance to target roles, personal branding, accessibility (WCAG), SEO for discoverability, and actionable steps to make the portfolio or GitHub more attractive for job applications. Include quick wins and a final action checklist tailored to maximizing job opportunities.`;
  const lines: string[] = [];
  lines.push(`Crawl summary (${pages.length} pages):`);
  pages.forEach((p, i) => {
    const linkCount = p.links.length;
    const heads = p.headings
      .slice(0, 8)
      .map((h) => `- ${h}`)
      .join("\n");
    lines.push(`Page ${i + 1}: ${p.url}`);
    lines.push(`Title: ${p.title || "(none)"}`);
    lines.push(
      `Meta description: ${p.hasMetaDescription ? "present" : "missing"}`
    );
    lines.push(`H1: ${p.hasH1 ? "present" : "missing"}`);
    lines.push(`Images missing alt: ${p.imagesMissingAlt}`);
    lines.push(`Approx. words: ${p.wordCount}`);
    if (heads) lines.push(`Headings:\n${heads}`);
    lines.push(`Links found: ${linkCount}`);
    lines.push("");
  });
  const user = `${header}\n\n${lines.join(
    "\n"
  )}\n\nOutput format:\n1) Top 10 prioritized recommendations with rationale and expected impact\n2) Quick wins\n3) Detailed section-wise suggestions (UX, Accessibility, Performance, SEO, Content, Visual)\n4) Final action checklist`;
  const system = `You are a senior web auditor. Be specific, actionable, and concise. When suggesting SEO or accessibility improvements, include concrete examples (e.g., example <title>, meta description, aria attributes).`;
  return { system, user };
}

function toPlainText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, "\n");
  text = text.replace(/```[a-zA-Z]*\n([\s\S]*?)```/g, "$1");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/^#{1,6}\s*/gm, "");
  text = text.replace(/\*\*|__/g, "");
  text = text.replace(/(?<!\*)\*(?!\*)|_/g, "");
  text = text.replace(/^>+\s?/gm, "");
  text = text.replace(/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, "");
  text = text.replace(/^\|(.+?)\|$/gm, (_, row) =>
    row
      .split("|")
      .map((c: string) => c.trim())
      .join("  •  ")
  );
  text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
  text = text.replace(/^\s*[-*+]\s+/gm, "• ");
  text = text.replace(/^\s*(\d+)\.\s+/gm, "$1) ");
  text = text.replace(/\|/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

export async function getChanges(
  startUrl: string,
  options?: { maxPages?: number; model?: string }
): Promise<string> {
  const maxPages = options?.maxPages ?? 8;
  const model = options?.model ?? "openai/gpt-oss-120b";
  const pages = await crawlSite(startUrl, maxPages);
  const { system, user } = buildAuditPrompt(startUrl, pages);
  const body = {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    model,
    temperature: 0.7,
    max_completion_tokens: 1200,
  } as const;
  try {
    const res = await axios.post(
      "https://ai.hackclub.com/chat/completions",
      body,
      {
        headers: { "Content-Type": "application/json" },
        timeout: 60000,
      }
    );
    const data = res.data as any;
    const content =
      data?.choices?.[0]?.message?.content ?? JSON.stringify(data);
    const plain = toPlainText(String(content));
    return plain;
  } catch (err: any) {
    const message = err?.response?.data
      ? JSON.stringify(err.response.data)
      : err?.message ?? String(err);
    return `Failed to generate review: ${message}`;
  }
}
