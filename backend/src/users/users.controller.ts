import { UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { Throttle } from '@nestjs/throttler';
import { Controller, Post, Body, Get, Param } from '@nestjs/common';
import { UsersService } from './users.service';
import { UserCode } from './entities/user-code.entity';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @UseGuards(AdminGuard)
  @Post('generate-codes')
  async generateCodes(@Body('count') count: number): Promise<string[]> {
    return this.usersService.generateCodes(count);
  }
  @UseGuards(AdminGuard)
  @Get('codes')
  async getAllCodes(): Promise<UserCode[]> {
    return this.usersService.getAllCodes();
  }
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Get('rated-movies/:code')
async getRatedMovies(@Param('code') code: string) {
  const movieIds = await this.usersService.getCodeRatedMovies(code);
  return { userRatedMovies: movieIds };
}


@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Get('is-admin/:code')
async isAdmin(@Param('code') code: string): Promise<boolean> {
  return this.usersService.isAdmin(code);
}

@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Get('is-valid/:code')
async isValidCode(@Param('code') code: string): Promise<{ isValid: boolean }> {
  try {
    await this.usersService.validateCode(code);
    return { isValid: true };
  } catch {
    return { isValid: false };
  }
}
}