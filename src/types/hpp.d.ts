declare module 'hpp' {
  import type { RequestHandler } from 'express';
  interface HppOptions {
    whitelist?: string | string[];
    checkQuery?: boolean;
    checkBody?: boolean;
    checkBodyOnlyForContentType?: string;
  }
  function hpp(options?: HppOptions): RequestHandler;
  export default hpp;
}
