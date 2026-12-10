/**
 * Shared Zod schemas for FrameForge RPC, API, and project boundaries.
 */
import "./config.js";

export const SCHEMAS_VERSION = 1;

export * from "./project.js";
export * from "./rpc.js";
export * from "./view.js";
