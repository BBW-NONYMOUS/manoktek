/**
 * The few Deno runtime APIs the Edge Functions use, declared for the editor's
 * TypeScript checker (see tsconfig.json). Not imported by any function, so it
 * is never deployed; the real types come from Deno at runtime.
 */
declare namespace Deno {
  export const env: {
    get(key: string): string | undefined;
  };
  export function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
}
