import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';

import { chromium, expect, type Page, test } from '@playwright/test';

import { qaBoards } from '../apps/api/test/f15-boards';
import { createJourney } from '../apps/api/test/j71-fixture';
import { client, endpoint, localK92 } from './phase-k/journey';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.skip(!localK92 || process.env.RUN_F15 !== '1', 'K92 after F14 only');
const block = 1024 * 1024;
async function hashes(file: string) {
  const result: string[] = [];
  for await (const chunk of createReadStream(file, { highWaterMark: block }))
    result.push(createHash('sha256').update(chunk).digest('hex'));
  return result;
}
test('F15 concurrent buyer downloads in desktop and mobile Chromium', async () => {
  test.setTimeout(1800000);
  const qa = await createJourney();
  const browser = await chromium.connect(endpoint).catch(async (error) => {
    await qa.close();
    throw error;
  });
  // Protect unrelated containers sharing this Docker VM during the stress test.
  const guard = setInterval(() => {
    const info = readFileSync('/proc/meminfo', 'utf8');
    const available = Number(info.match(/MemAvailable:\s+(\d+)/)?.[1]);
    const swap = Number(info.match(/SwapFree:\s+(\d+)/)?.[1]);
    if (available < 350000 && available + swap < 1250000) {
      clearInterval(guard);
      process.stderr.write('Stopping F15 due to low Docker VM memory\n');
      void browser.close();
    }
  }, 500);
  try {
    const accounts = [qa.buyer];
    while (accounts.length < 30) accounts.push(await qa.user('buyer'));
    const boards = await qaBoards(
      accounts.map((a) => a.id),
      qa.sales.id,
    );
    const expected = {
      image: await hashes('/tmp/f15-reviewed.png'),
      pdf: await hashes('/tmp/profile.pdf'),
    };
    const pages: Page[] = [];
    for (let i = 0; i < 6; i++) {
      const mobile = i % 2 === 1;
      const page = await browser.newPage({
        viewport: mobile ? { width: 360, height: 800 } : { width: 1440, height: 960 },
        isMobile: mobile,
        hasTouch: mobile,
        serviceWorkers: 'block',
      });
      await page.route('http://127.0.0.1:5192/f15', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<meta name="viewport" content="width=device-width">',
        }),
      );
      await page.goto('http://127.0.0.1:5192/f15');
      await page.unrouteAll();
      pages.push(page);
    }
    const tokens: string[] = [];
    for (const { email, password } of accounts) {
      const auth = await client(pages[tokens.length % 6].context())<{ accessToken: string }>(
        '/auth/login',
        { email, password },
      );
      tokens.push(auth.accessToken);
    }
    for (const count of [20, 30])
      for (const round of ['image', 'mixed', 'pdf']) {
        const pending = await Promise.all(
          boards.slice(0, count).map(async (board, i) => {
            const kind =
              round === 'image' || (round === 'mixed' && i < count / 2) ? 'image' : 'pdf';
            const page = pages[i % 6];
            const path = await page.evaluate(
              async ({ url, token }) => {
                const r = await fetch(url, {
                  credentials: 'omit',
                  headers: { Authorization: 'Bearer ' + token },
                });
                if (!r.ok) throw Error('grant ' + r.status);
                return (await r.json()).url as string;
              },
              { url: board[kind], token: tokens[i] },
            );
            if (!path.startsWith('/api/v1/staff/rfq-content/')) throw Error('Unexpected grant');
            return { page, kind, path, token: tokens[i] } as const;
          }),
        );
        const results = await Promise.all(
          pending.map(({ page, path, token, kind }, i) =>
            page.evaluate(
              async ({ path, token, block, expected, fullBlob }) => {
                const start = Date.now();
                try {
                  const r = await fetch(path, {
                    credentials: 'omit',
                    headers: { Authorization: 'Bearer ' + token },
                    signal: AbortSignal.timeout(240000),
                  });
                  const headers = Date.now();
                  // Hash one block at a time so the load generator does not retain gigabytes of PDFs.
                  // One desktop and one mobile session use the full Blob path used by FilePreview.
                  const dataStream = fullBlob ? (await r.blob()).stream() : r.body!;
                  const reader = dataStream.getReader();
                  const buf = new Uint8Array(block);
                  let used = 0,
                    index = 0,
                    ok = r.status === 200;
                  const verify = async () => {
                    const hash = await crypto.subtle.digest('SHA-256', buf.subarray(0, used));
                    const actual = Array.from(new Uint8Array(hash), (n) =>
                      n.toString(16).padStart(2, '0'),
                    ).join('');
                    if (actual !== expected[index++]) ok = false;
                    used = 0;
                  };
                  for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    for (let offset = 0; offset < value.length;) {
                      const n = Math.min(block - used, value.length - offset);
                      buf.set(value.subarray(offset, offset + n), used);
                      used += n;
                      offset += n;
                      if (used === block) await verify();
                    }
                  }
                  if (used) await verify();
                  if (index !== expected.length) ok = false;
                  const end = Date.now();
                  return { start, headers, end, status: r.status, ok };
                } catch (err) {
                  return {
                    start,
                    headers: Date.now(),
                    end: Date.now(),
                    status: (err as Error).name,
                    ok: false,
                  };
                }
              },
              { path, token, block, expected: expected[kind], fullBlob: i < 2 },
            ),
          ),
        );
        const times = results.map((r) => r.end - r.start);
        const peak = (key: 'start' | 'headers') =>
          Math.max(
            ...results.map((r) => results.filter((x) => x[key] <= r[key] && r[key] < x.end).length),
          );
        const overlap = peak('start');
        const streams = peak('headers');
        process.stdout.write(
          JSON.stringify({
            count,
            round,
            overlap,
            streams,
            times,
            errors: results.filter((r) => !r.ok).map((r) => r.status),
          }) + '\n',
        );
        expect(results.every((r) => r.ok)).toBe(true);
        expect(overlap).toBe(count);
        if (round === 'pdf') expect(streams).toBe(count);
      }
  } finally {
    clearInterval(guard);
    try {
      await browser.close();
    } finally {
      await qa.close();
    }
  }
});
