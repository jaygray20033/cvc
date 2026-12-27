import { randomUUID } from 'node:crypto';

import { type BrowserContext } from '@playwright/test';
export const localK92 = process.env.RUN_K92 === '1';
export const endpoint = localK92 ? 'ws://127.0.0.1:39271' : 'ws://web:39271';
const root = 'http://api:3000/api/v1';
export function client(context: BrowserContext, token?: string) {
  return async function call<T = unknown>(
    path: string,
    data?: unknown,
    expected = 200,
    method = data === undefined ? 'GET' : 'POST',
  ): Promise<T> {
    const res = await context.request.fetch(root + path, {
      method,
      data,
      headers: {
        ...(typeof data === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        'Idempotency-Key': randomUUID(),
      },
      failOnStatusCode: false,
      timeout: 45000,
    });
    if (res.status() !== expected) {
      const code = (await res.json().catch(() => ({}))) as { code?: string };
      throw new Error(
        method +
          ' ' +
          path.split('?')[0] +
          ' expected ' +
          expected +
          ' received ' +
          res.status() +
          ' ' +
          (code.code ?? ''),
      );
    }
    return (res.status() === 204 ? undefined : await res.json()) as T;
  };
}

export type Api = ReturnType<typeof client>;
export async function approve(api: Api, path: string, options: { quoteId: string }[]) {
  const read = () =>
    api<
      {
        id: string;
        approval: { token: string };
        reviewFiles: { id: string; sequence: number; decision: string }[];
      }[]
    >(path + '/proposal-candidates');
  for (const option of options) {
    const row = (await read()).find((q) => q.id === option.quoteId)!;
    for (const file of row.reviewFiles.filter((x) => x.decision === 'PENDING'))
      await api(path + '/quotes/' + row.id + '/materials/' + file.id + '/review', {
        decision: 'INTERNAL',
        sequence: file.sequence,
      });
    const { approval } = (await read()).find((q) => q.id === option.quoteId)!;
    await api(
      path + '/proposal-approvals',
      {
        token: approval.token,
        option,
        checks: { company: true, product: true, pricing: true, security: true },
      },
      201,
    );
  }
  const body = { reviewed: true, options };
  const { previewVersion } = await api<{ previewVersion: string }>(
    path + '/proposal-preview',
    body,
  );
  return { ...body, previewVersion };
}
