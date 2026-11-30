import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ACCESS_CODE_HEADER, isAdminCode } from './access-code';

/**
 * Allows the request only if the X-Access-Code header holds an admin code.
 * Uses DataSource (global) rather than UsersService so it works in any module.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly dataSource: DataSource) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req.headers[ACCESS_CODE_HEADER];
    if (!header) {
      throw new UnauthorizedException('Admin access code required');
    }
    if (!(await isAdminCode(this.dataSource, header))) {
      throw new ForbiddenException('Admin access only');
    }
    return true;
  }
}
