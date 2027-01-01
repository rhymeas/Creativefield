/* The website's robots.txt and sitemap.xml. Only the hosted site registers them; the local studio has neither (404).
   The articles are the blog list's own, as the build wrote them (scripts/site-entry-plugin.ts). The site's pages are
   addressed after a "#", so these are the addresses the site itself links to. */
import {readFile} from "node:fs/promises";
import path from "node:path";
import type {FastifyInstance} from "fastify";

const escape = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

async function articles(uiRoot: string): Promise<{slug: string; date: string}[]> {
  try { return JSON.parse(await readFile(path.join(uiRoot, "journal-pages.json"), "utf8")); }
  catch { return []; }
}

export function siteIndexRoutes(app: FastifyInstance, uiRoot: string, origin: string) {
  const base = origin.replace(/\/+$/, "");
  app.get("/robots.txt", async (_request, reply) => reply.header("Cache-Control", "public, max-age=3600").type("text/plain; charset=utf-8")
    .send(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`));
  app.get("/sitemap.xml", async (_request, reply) => {
    const pages = [{at: "/"}, {at: "/#home/download"}, {at: "/#home/journal"},
      ...(await articles(uiRoot)).map(({slug, date}) => ({at: `/#home/journal/${slug}`, date}))];
    const urls = pages.map((page: {at: string; date?: string}) => {
      const day = page.date ? new Date(`${page.date} UTC`) : undefined;
      return `  <url><loc>${escape(base + page.at)}</loc>${day && !Number.isNaN(day.getTime()) ? `<lastmod>${day.toISOString().slice(0, 10)}</lastmod>` : ""}</url>`;
    });
    return reply.header("Cache-Control", "public, max-age=3600").type("application/xml; charset=utf-8")
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  });
}
