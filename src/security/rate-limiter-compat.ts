import type { IncomingMessage } from "node:http";
import { loadSecurityPolicy } from "./policy.js";
import {
  BoundedAuthRateLimiter,
  resolveClientIp,
  type RateLimiterOptions,
} from "./rate-limiter.js";

export {
  BoundedAuthRateLimiter,
  isLoopbackIp,
  resolveClientIp,
} from "./rate-limiter.js";

export class AuthRateLimiter extends BoundedAuthRateLimiter {
  constructor(options?: RateLimiterOptions) {
    super(options);
  }
}

export function getClientIpCompat(req: IncomingMessage): string {
  const policy = loadSecurityPolicy();
  return resolveClientIp(req, policy);
}
