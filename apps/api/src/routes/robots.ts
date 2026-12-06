/**
 * `GET /robots.txt` (FC 091 R2): search engines may crawl the product images the storefront
 * shows (`/v1/media/<sha256>`), so they appear in image search and in shared cards, and nothing
 * else of the API.
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';

/** The rules the API serves: product images open, every other path closed. */
const API_ROBOTS_TXT = 'User-agent: *\nAllow: /v1/media/\nDisallow: /\n';

/**
 * Registers the robots.txt route.
 *
 * @param app - Fastify instance.
 */
export function registerRobotsRoute(app: FastifyInstance): void {
  app.get('/robots.txt', async (_request, reply) =>
    reply
      .type('text/plain; charset=utf-8')
      .header('cache-control', 'public, max-age=86400')
      .send(API_ROBOTS_TXT)
  );
}
