import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { UserCode } from './entities/user-code.entity';
import { Rating } from '../ratings/entities/rating.entity';

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

// Always exactly 6 characters (the old Math.random()-based version could be shorter)
function randomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserCode)
    private userCodeRepo: Repository<UserCode>,
    private dataSource: DataSource,
  ) {}

  async generateCodes(count: number): Promise<string[]> {
    const codes : string [] = [];
    for (let i = 0; i < count; i++) {
      let code: string;
      do {
        code = randomCode();
      } while (await this.userCodeRepo.findOne({ where: { code } }));
      const newCode = this.userCodeRepo.create({ code, ratedMovies: [] });
      await this.userCodeRepo.save(newCode);
      codes.push(code);
    }
    return codes;
  }

async validateCode(code: string): Promise<void> {
  const userCode = await this.userCodeRepo.findOne({ where: { code } });
  if (!userCode) {
    throw new BadRequestException('Invalid code');
  }
}

// Add this method to mark a movie as rated after successful rating creation
async markMovieAsRated(code: string, movieId: number): Promise<void> {
  const userCode = await this.userCodeRepo.findOne({ where: { code } });
  if (userCode && !userCode.ratedMovies.includes(movieId)) {
    userCode.ratedMovies.push(movieId);
    await this.userCodeRepo.save(userCode);
  }
}
  async getTotalCodes(): Promise<number> {
    return this.userCodeRepo.count();
  }
// "Used" = has voted at least once; the ratings table is the source of truth
async getUsedCodesCount(): Promise<number> {
  const [row] = await this.dataSource.query('SELECT count(DISTINCT "userCode")::int AS n FROM rating');
  return row?.n ?? 0;
}

async getUsedCodesList(): Promise<UserCode[]> {
  return this.userCodeRepo
    .createQueryBuilder('uc')
    .where('EXISTS (SELECT 1 FROM rating r WHERE r."userCode" = uc.code)')
    .getMany();
}


  async clearAllCodes(): Promise<void> {
    await this.userCodeRepo.delete({});
  }

  async getAllCodes(): Promise<UserCode[]> {
    return this.userCodeRepo.find();
  }
async getCodeRatedMovies(code: string): Promise<number[]> {
  // One round trip: is the code real, and which films has it rated
  const [row] = await this.dataSource.query(
    `SELECT coalesce(array_agg(r."movieId") FILTER (WHERE r."movieId" IS NOT NULL), '{}') AS ids
       FROM user_code uc LEFT JOIN rating r ON r."userCode" = uc.code
      WHERE uc.code = $1
      GROUP BY uc.id`,
    [code],
  );
  if (!row) {
    throw new BadRequestException('Invalid code');
  }
  return (row.ids as Array<number | string>).map(id => Number(id)).filter(id => id > 0);
}


  async clearRatedMovies(): Promise<void> {
    const allCodes = await this.userCodeRepo.find();
    for (const code of allCodes) {
      code.ratedMovies = [];
      await this.userCodeRepo.save(code);
    }
  }
  // ---- Entrance kiosk ----

  // Atomically reserve the next never-shown, never-used attendee code.
  // SKIP LOCKED lets two kiosks call this at the same time without getting the same code.
  async issueNextCode(): Promise<string | null> {
    const res = await this.dataSource.query(`
      UPDATE user_code SET "issuedAt" = now()
      WHERE id = (
        SELECT id FROM user_code
        WHERE "isAdmin" = false AND "issuedAt" IS NULL AND "claimedAt" IS NULL
        ORDER BY id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING code`);
    // TypeORM returns [rows, affectedCount] for UPDATE ... RETURNING on Postgres
    const rows = Array.isArray(res?.[0]) ? res[0] : res;
    return rows?.[0]?.code ?? null;
  }

  // Mark a code as used on its first login; later logins keep the first timestamp
  async claimCode(code: string): Promise<void> {
    await this.userCodeRepo.update({ code, claimedAt: IsNull() }, { claimedAt: new Date() });
  }

  /** Login: true if the code exists; marks it claimed on first use. One query. */
  async loginWithCode(code: string): Promise<boolean> {
    const result = await this.dataSource.query(
      `UPDATE user_code SET "claimedAt" = coalesce("claimedAt", now())
        WHERE code = $1 RETURNING id`,
      [code],
    );
    // TypeORM returns [rows, count] for UPDATE ... RETURNING on Postgres
    const rows = Array.isArray(result?.[0]) ? result[0] : result;
    return rows.length > 0;
  }

  async isClaimed(code: string): Promise<boolean> {
    const userCode = await this.userCodeRepo.findOne({ where: { code } });
    return !!userCode?.claimedAt;
  }

  async getKioskStats(): Promise<{ total: number; issued: number; claimed: number; remaining: number }> {
    const [row] = await this.dataSource.query(`
      SELECT count(*)::int AS total,
             count("issuedAt")::int AS issued,
             count("claimedAt")::int AS claimed,
             count(*) FILTER (WHERE "issuedAt" IS NULL AND "claimedAt" IS NULL)::int AS remaining
      FROM user_code WHERE "isAdmin" = false`);
    return row;
  }

  async isAdmin(code: string): Promise<boolean> {
    const userCode = await this.userCodeRepo.findOne({ where: { code } });
    return userCode ? userCode.isAdmin : false;
  }


}