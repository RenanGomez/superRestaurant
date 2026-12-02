import { isIP } from "node:net";

export type DeploymentMode = "hosted" | "local" | "selfhost";

export interface ClientIpRequest {
  readonly headers?: {
    readonly "cf-connecting-ip"?: unknown;
    readonly "x-forwarded-for"?: unknown;
  };
  readonly socket?: { readonly remoteAddress?: string };
}

/**
 * Resolves the login limiter's client address.
 *
 * `local` sits behind the loopback tunnel/proxy, so `CF-Connecting-IP` is honoured
 * only when the TCP peer is loopback; a caller reaching the API from any other
 * address cannot change its limiter key with that header. `hosted` and `selfhost`
 * keep the previous behaviour: `x-forwarded-for` is read only when a trusted proxy
 * is configured, taking the hop appended by the outermost trusted proxy. Anything
 * missing, too long or not an IP literal falls back to the socket address.
 */
export function resolveClientIp(
  request: ClientIpRequest,
  trustForwardedFor: boolean,
  trustedProxyHops = 1,
  deploymentMode: DeploymentMode = "hosted",
): string {
  const socketAddress = readSocketAddress(request);
  if (deploymentMode === "local") {
    if (!isLoopback(socketAddress)) return socketAddress;
    const connectingIp = request.headers?.["cf-connecting-ip"];
    if (typeof connectingIp === "string" && connectingIp.length <= 128) {
      const candidate = connectingIp.trim();
      if (isIP(candidate) !== 0) return candidate;
    }
    return socketAddress;
  }
  if (trustForwardedFor && Number.isSafeInteger(trustedProxyHops) && trustedProxyHops >= 1) {
    const forwarded = request.headers?.["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.length <= 1_024) {
      const hops = forwarded.split(",").map((hop) => hop.trim()).filter((hop) => hop !== "");
      const candidate = hops[hops.length - trustedProxyHops];
      if (candidate !== undefined && isIP(candidate) !== 0) return candidate;
    }
  }
  return socketAddress;
}

function readSocketAddress(request: ClientIpRequest): string {
  const address = request.socket?.remoteAddress;
  return typeof address === "string" && address !== "" ? address : "unknown";
}

function isLoopback(address: string): boolean {
  const normalized = address.trim().toLowerCase();
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
  if (normalized.startsWith("::ffff:")) return isLoopback(normalized.slice("::ffff:".length));
  return isIP(normalized) === 4 && normalized.startsWith("127.");
}
