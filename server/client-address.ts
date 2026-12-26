import {isIP} from "node:net";
import type {FastifyRequest} from "fastify";

/* Who is calling, for rate limits only: never stored and never logged.
   Behind Railway every connection comes from its edge, so the socket address is the same for everybody. The edge writes
   the visitor's address into X-Real-IP and replaces a copy the visitor sent. X-Forwarded-For is not used: Railway's own
   answers disagree on whether visitor-made entries survive in it. The header counts only when the operator names it
   (CREATIVEFIELD_CLIENT_IP_HEADER; scripts/railway-start.mjs sets it on Railway), because without that edge in front
   anyone could write it. A missing or malformed value falls back to the socket address, which limits more, not less. */
export function clientAddress(request: Pick<FastifyRequest, "ip" | "headers">, env: NodeJS.ProcessEnv = process.env): string {
  const name = env.CREATIVEFIELD_CLIENT_IP_HEADER?.trim().toLowerCase();
  const named = name ? request.headers[name] : undefined;
  return network(typeof named === "string" && isIP(named.trim()) ? named.trim() : request.ip);
}

/** One household or phone has a whole IPv6 /64, so it counts as one caller. */
export function network(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return mapped;
  if (isIP(address) !== 6) return address;
  const [head, tail = ""] = address.toLowerCase().split("%")[0].split("::"), left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const full = address.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map(part => part.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
