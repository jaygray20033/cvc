import type { ConfigService } from '@nestjs/config';

import type { RemoteRoute } from './catalog-remote';

export function catalogRoutes(config: ConfigService): Array<RemoteRoute | { provider: 'stub' }> {
  const env = config.get<string>('app.nodeEnv', '');
  const mode = config.get<string>('catalogTranslate.provider', 'off');
  if (env !== 'production')
    return mode === 'stub' && ['development', 'test'].includes(env) ? [{ provider: 'stub' }] : [];
  if (mode === 'google') return [{ provider: 'google' }];
  if (mode !== 'free') return [];

  const routes: RemoteRoute[] = [{ provider: 'google' }];
  const gemini = config.get<string>('catalogTranslate.geminiKey');
  const router = config.get<string>('catalogTranslate.openrouterKey');
  if (gemini && config.get('catalogTranslate.geminiUnbilled') === true)
    routes.push({ provider: 'gemini', key: gemini });
  if (router) routes.push({ provider: 'openrouter', key: router });
  return routes;
}
