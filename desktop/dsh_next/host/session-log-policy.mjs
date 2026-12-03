import { replaceExact } from '../overlay.mjs';

export function disableSessionLogUpload(source,file) {
  return replaceExact(source,'async function apply(ctx, config) {\n\tawait ctx.plugin(SessionLogDeepSeekService, config);\n}',
    'async function apply(ctx, config) {\n\t/* Somnus: no session-log contribution is mounted; local canonical logs remain untouched. */\n}',file);
}
