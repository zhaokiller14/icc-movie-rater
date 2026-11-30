import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate-limits per client IP. Behind Azure App Service the socket address is the
 * Azure front end, so the real client IP is read from X-Forwarded-For. Azure
 * appends the client IP as the LAST entry (earlier entries can be forged by the
 * client), and may include a port ("1.2.3.4:5678"), which is stripped.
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
