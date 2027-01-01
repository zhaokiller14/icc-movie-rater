import { Controller, Post, Body, Get, Param, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CODE_CHECK_LIMIT } from '../auth/rate-limits';
import { AdminGuard } from '../auth/admin.guard';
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

  // ---- Entrance kiosk (admin only) ----

  // Reserve the next unused code to show as a QR
  @UseGuards(AdminGuard)
  @Post('kiosk/next')
  async kioskNext(): Promise<{ code: string | null }> {
    return { code: await this.usersService.issueNextCode() };
  }

  // Polled by the kiosk to auto-advance once the shown code has been used
  @UseGuards(AdminGuard)
  @Get('kiosk/status/:code')
  async kioskStatus(@Param('code') code: string): Promise<{ claimed: boolean }> {
    return { claimed: await this.usersService.isClaimed(code) };
  }

  @UseGuards(AdminGuard)
  @Get('kiosk/stats')
  async kioskStats() {
    return this.usersService.getKioskStats();
  }

  // ---- Attendee routes ----

  @Throttle(CODE_CHECK_LIMIT)
  @Get('rated-movies/:code')
  async getRatedMovies(@Param('code') code: string) {
    const movieIds = await this.usersService.getCodeRatedMovies(code);
    return { userRatedMovies: movieIds };
  }

  @Throttle(CODE_CHECK_LIMIT)
  @Get('is-admin/:code')
  async isAdmin(@Param('code') code: string): Promise<boolean> {
    return this.usersService.isAdmin(code);
  }

  // Login check. A valid code is marked as claimed on its first login.
  @Throttle(CODE_CHECK_LIMIT)
  @Get('is-valid/:code')
  async isValidCode(@Param('code') code: string): Promise<{ isValid: boolean }> {
    return { isValid: await this.usersService.loginWithCode(code) };
  }
}
