import {HttpError} from "./auth";

type Window = {count: number; until: number};
export type Rule = {key: string; limit: number; ms: number};
const MINUTE = 60_000;

/** Fixed windows in memory. One server process answers the site (its /data volume allows only one), so no shared store
 *  is needed; a restart clears the counts. A full table drops its oldest entry instead of refusing everybody. */
export class RateLimiter {
  private windows = new Map<string, Window>();
  constructor(private max = 20_000, private now: () => number = Date.now) {}
  /** Counts one attempt against every rule, or refuses without counting. The count goes up before the slow password
   *  check, so many requests at once cannot slip past it. Returns the undo for an attempt that succeeded. */
  take(rules: Rule[], message = "Too many attempts. Wait a few minutes and try again."): () => void {
    const now = this.now();
    for (const rule of rules) {
      const held = this.windows.get(rule.key);
      if (held && held.until > now && held.count >= rule.limit) throw new HttpError(429, message);
    }
    const counted = rules.map(rule => {
      let held = this.windows.get(rule.key);
      if (!held || held.until <= now) { this.windows.delete(rule.key); held = {count: 0, until: now + rule.ms}; this.windows.set(rule.key, held); }
      held.count++;
      return held;
    });
    while (this.windows.size > this.max) this.windows.delete(this.windows.keys().next().value!);
    return () => { for (const held of counted) held.count = Math.max(0, held.count - 1); };
  }
}

/** Guessing a password or recovery code: per caller, per account from one caller, and per account from everywhere.
 *  An address nobody registered is counted the same way, so the limit says nothing about who has an account. */
export const signInRules = (address: string, email: string): Rule[] => [
  {key: `in:${address}`, limit: 20, ms: 15 * MINUTE},
  {key: `in:${address}|${email}`, limit: 6, ms: 15 * MINUTE},
  {key: `in:*|${email}`, limit: 60, ms: 60 * MINUTE},
];
export const signUpRules = (address: string): Rule[] => [{key: `up:${address}`, limit: 5, ms: 60 * MINUTE}];
export const guestRules = (address: string): Rule[] => [{key: `guest:${address}`, limit: 30, ms: MINUTE}];
export const otherAuthRules = (address: string): Rule[] => [{key: `auth:${address}`, limit: 15, ms: MINUTE}];
