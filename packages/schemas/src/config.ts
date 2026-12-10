import { z } from "zod";

// Disable Zod v4's `new Function` JIT before any schema is constructed so strict CSP
// (`script-src 'self' 'wasm-unsafe-eval'`) never emits `script-src: eval` violations.
z.config({ jitless: true });
