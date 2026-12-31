import { readFileSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/** The public page has no scripts and loads nothing from other servers. */
const SITE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/** What is wrong with the address to contact, if anything. That must not stop the service, which screens depend on. */
export function contactProblem(contactEmail?: string): string | null {
  if (!contactEmail) return 'The front page shows no way to contact you. Set BILLBOARD_CONTACT_EMAIL to add one.';
  return z.email().safeParse(contactEmail).success ? null : 'BILLBOARD_CONTACT_EMAIL is not an email address, so the front page shows no way to contact you.';
}

/** The page, with the address to contact. Without a good one, everything about contacting is left out. */
export function fillPage(html: string, contactEmail?: string): string {
  if (!contactEmail || contactProblem(contactEmail)) return html.replace(/<!--contact-->[\s\S]*?<!--\/contact-->/g, '');
  return html
    .replaceAll('{{contact-link}}', escapeHtml(`mailto:${encodeURIComponent(contactEmail).replace('%40', '@')}?subject=Billboard`))
    .replaceAll('{{contact}}', escapeHtml(contactEmail));
}

/** The central server's public front page. Studio itself is at /login and /manage, and asks for the session once loaded. */
export async function addSitePages(app: FastifyInstance, { siteDir, studioDir, contactEmail }: { siteDir: string; studioDir: string; contactEmail?: string }): Promise<void> {
  const page = fillPage(readFileSync(path.join(siteDir, 'index.html'), 'utf8'), contactEmail);
  app.get('/', (_request, reply) => reply.type('text/html; charset=utf-8').headers({ 'content-security-policy': SITE_CSP, 'cache-control': 'no-cache' }).send(page));
  // The pictures and styles only: the page itself would still have its placeholders.
  await app.register(fastifyStatic, { root: path.resolve(siteDir, 'static'), prefix: '/site/', decorateReply: false });
  // Not decided by the login cookie: browsers leave it out when someone follows a link from another
  // website, and would show the sign-in form to people who are signed in.
  for (const url of ['/login', '/manage']) {
    app.get(url, (_request, reply) => reply.sendFile('index.html', path.resolve(studioDir)));
    // Studio's own addresses are relative, so it only works without the slash.
    app.get(`${url}/`, (_request, reply) => reply.redirect(url));
  }
}
