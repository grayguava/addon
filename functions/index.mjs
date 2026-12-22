// Composition root: pause -> rate limit -> token auth -> admin API -> add-on handler.
import { createAddon } from './addon.mjs';
import { withAdmin } from './auth/admin.mjs';
import { withPause, withRateLimit } from './auth/middleware.mjs';
import { withTokenAuth } from './auth/token.mjs';

export { createAddon } from './addon.mjs';
export function createWorker(options) {
  return withPause(withRateLimit(withTokenAuth(withAdmin(createAddon(options)))));
}
