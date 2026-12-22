import { translate } from '@vitalets/google-translate-api';

import { translateRemote } from './catalog-remote';

jest.mock('@vitalets/google-translate-api', () => ({ translate: jest.fn() }));
const input = '不锈钢保温杯 ⟦0⟧';
const output = 'Bình giữ nhiệt inox ⟦0⟧';
const key = 'test-only';
const completion = (content: string, finish_reason = 'stop') =>
  Response.json({ choices: [{ message: { content }, finish_reason }] });

describe('I5.2 remote catalog adapters with no external network', () => {
  const google = jest.mocked(translate);
  let http: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    google.mockReset();
    http = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
  });
  afterEach(() => jest.restoreAllMocks());
  it('uses the Google library with bounded, non-redirecting Chinese to Vietnamese requests', async () => {
    google.mockResolvedValue({
      text: output,
      raw: {
        sentences: [],
        src: 'zh-CN',
        confidence: 1,
        ld_result: { srclangs: [], srclangs_confidences: [], extended_srclangs: [] },
      },
    });
    await expect(translateRemote({ provider: 'google' }, input)).resolves.toBe(output);
    expect(google).toHaveBeenCalledWith(
      input,
      expect.objectContaining({
        from: 'zh-CN',
        to: 'vi',
        fetchOptions: expect.objectContaining({
          redirect: 'error',
          signal: expect.any(AbortSignal),
        }),
      }),
    );
    expect(http).not.toHaveBeenCalled();
  });
  it.each(['gemini', 'openrouter'] as const)(
    'sends only the masked field to %s',
    async (provider) => {
      http.mockResolvedValue(completion(output));
      await expect(translateRemote({ provider, key }, input)).resolves.toBe(output);
      const [url, init] = http.mock.calls[0]!;
      expect(url).toBe(
        provider === 'gemini'
          ? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
          : 'https://openrouter.ai/api/v1/chat/completions',
      );
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer ' + key });
      expect(init?.redirect).toBe('error');
      expect(init?.body).not.toContain(key);
      const payload = JSON.parse(String(init?.body));
      expect(payload.messages[1]).toEqual({ role: 'user', content: JSON.stringify(input) });
      expect(payload.model).toBe(
        provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'openrouter/free',
      );
      if (provider === 'openrouter')
        expect(payload.provider).toMatchObject({
          max_price: { prompt: 0, completion: 0 },
          data_collection: 'deny',
        });
    },
  );
  it.each(['gemini', 'openrouter'] as const)(
    'decodes a JSON wrapper from %s before checking output',
    async (provider) => {
      http.mockResolvedValueOnce(completion(JSON.stringify(output)));
      await expect(translateRemote({ provider, key }, input)).resolves.toBe(output);
      http.mockResolvedValueOnce(completion('"Bình giữ nhiệt \\u003cscript\\u003e"'));
      await expect(translateRemote({ provider, key }, input)).rejects.toThrow(
        'CATALOG_PROVIDER_UNAVAILABLE',
      );
    },
  );
  it('redacts Google errors, including rate-limit URLs and user data', async () => {
    google.mockRejectedValue(Object.assign(new Error('private text'), { status: 429 }));
    await expect(translateRemote({ provider: 'google' }, input)).rejects.toMatchObject({
      message: 'CATALOG_PROVIDER_UNAVAILABLE',
      status: 429,
    });
  });
  it.each(['微信 123', '采购价 12元', '杯子 test@example.com', '文本'.repeat(2501)])(
    'rejects unsafe or oversized text before dispatch %#',
    async (text) => {
      await expect(translateRemote({ provider: 'gemini', key }, text)).rejects.toThrow(
        'CATALOG_PROVIDER_UNAVAILABLE',
      );
      expect(http).not.toHaveBeenCalled();
    },
  );
  it('rejects refusal, incomplete responses, non-translations and private data', async () => {
    for (const res of [
      new Response('private', { status: 403 }),
      completion(output, 'length'),
      completion(input),
      completion('微信'),
      completion('Giá vốn 500'),
      completion('a@example.com'),
      completion('<b>Inox</b>'),
      Response.json({ error: key }),
    ]) {
      http.mockResolvedValueOnce(res);
      await expect(translateRemote({ provider: 'openrouter', key }, input)).rejects.toThrow(
        'CATALOG_PROVIDER_UNAVAILABLE',
      );
    }
  });
});
