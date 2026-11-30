import { DataSource } from 'typeorm';
import { UserCode } from '../users/entities/user-code.entity';

// Header the frontend sends with the logged-in user's code (see access-code.interceptor.ts)
export const ACCESS_CODE_HEADER = 'x-access-code';

export function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}

export async function isAdminCode(dataSource: DataSource, value: unknown): Promise<boolean> {
  const code = normalizeCode(value);
  if (!code) return false;
  const user = await dataSource.getRepository(UserCode).findOne({ where: { code } });
  return !!user?.isAdmin;
}
