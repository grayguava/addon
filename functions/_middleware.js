// Pages entry: API routes go to the handler, everything else is static web/.
import { createWorker } from './index.mjs';
const handler = createWorker();
export async function onRequest(context) {
  const { pathname } = new URL(context.request.url);
  if (pathname.startsWith('/api/v1/')) {
    return handler(context.request, context.env);
  }
  return context.next();
}
