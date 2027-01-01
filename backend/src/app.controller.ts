import { UseGuards } from '@nestjs/common';
import { AdminGuard } from './auth/admin.guard';
import { SkipThrottle } from '@nestjs/throttler';
import { Controller, Get, Post, Body, HttpStatus } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @SkipThrottle()
  @Get('health')
  getHealth(): { status: string; timestamp: string } {
    return {
      status: 'OK',
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AdminGuard)
  @Get('status')
  async getApplicationStatus() {
    return await this.appService.getApplicationStatus();
  }

  @UseGuards(AdminGuard)
  @Post('initialize')
  async initializeApplication(@Body('generateCodes') generateCodesCount?: number) {
    return await this.appService.initializeApplication(generateCodesCount);
  }

  @UseGuards(AdminGuard)
  @Get('stats')
  async getStatistics() {
    return await this.appService.getStatistics();
  }
}