// Pages entry: API routes go to the handler, everything else is static web/.
import { createWorker } from './lib.mjs';
const handler = createWorker();
export async function onRequest(context) {
  const { pathname } = new URL(context.request.url);
  if (pathname.startsWith('/k/') || pathname.startsWith('/admin/') || pathname === '/health') {
    return handler(context.request, context.env);
  }
  return context.next();
}
