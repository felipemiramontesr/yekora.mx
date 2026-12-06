import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerRobotsRoute } from './robots';

describe('GET /robots.txt (FC 091 R2)', () => {
  it('opens the product images to crawlers and closes the rest of the API', async () => {
    const app = Fastify();
    registerRobotsRoute(app);
    const res = await app.inject('/robots.txt');
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.body.split('\n')).toEqual([
      'User-agent: *',
      'Allow: /v1/media/',
      'Disallow: /',
      '',
    ]);
  });
});
