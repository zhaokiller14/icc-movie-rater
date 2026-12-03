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
async getUsedCodesCount(): Promise<number> {
  const allCodes = await this.userCodeRepo.find();
  const usedCodes = allCodes.filter(code => 
    code.ratedMovies && code.ratedMovies.length > 0
  );
  return usedCodes.length;
}

async getUsedCodesList(): Promise<UserCode[]> {
  const allCodes = await this.userCodeRepo.find();
  return allCodes.filter(code => 
    code.ratedMovies && code.ratedMovies.length > 0
  );
}


  async clearAllCodes(): Promise<void> {
    await this.userCodeRepo.delete({});
  }

  async getAllCodes(): Promise<UserCode[]> {
    return this.userCodeRepo.find();
  }
async getCodeRatedMovies(code: string): Promise<number[]> {
  const userCode = await this.userCodeRepo.findOne({ where: { code } });
  if (!userCode) {
    throw new BadRequestException('Invalid code');
  }

  // Source of truth is the ratings table (ratedMovies can drift under concurrency)
  const rows = await this.dataSource
    .getRepository(Rating)
    .createQueryBuilder('rating')
    .select('rating.movieId', 'movieId')
    .where('rating.userCode = :code', { code })
    .getRawMany();
  return rows.map(r => parseInt(r.movieId, 10)).filter(id => id > 0);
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