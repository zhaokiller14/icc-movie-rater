import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate-limits per client IP. In production nginx sits in front of the app, so the
 * socket address is 127.0.0.1; the real client IP comes from X-Forwarded-For,
 * which nginx overwrites with $remote_addr (deploy/aws/nginx-api.conf). The LAST
 * entry is used because any earlier ones could be forged by the client if a proxy
 * appends instead; a ":port" suffix is stripped.
 */
@Injectable()
export class IpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const forwarded = req.headers?.['x-forwarded-for'];
    const raw =
      typeof forwarded === 'string' && forwarded.length > 0
        ? forwarded.split(',').pop()!.trim()
        : req.socket?.remoteAddress ?? req.ip ?? 'unknown';
    return stripPort(raw);
  }
}

function stripPort(ip: string): string {
  if (ip.startsWith('[')) return ip.slice(1, ip.indexOf(']')); // [ipv6]:port
  const parts = ip.split(':');
  return parts.length === 2 ? parts[0] : ip; // ipv4:port → ipv4; bare ipv6 untouched
}
