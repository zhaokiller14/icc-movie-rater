import { UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { Controller, Post, Get, Param } from '@nestjs/common';
import { AdminService } from './admin.service';

@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @UseGuards(AdminGuard)
  @Post('select-movie/:id')
  async selectMovie(@Param('id') id: number) {
    await this.adminService.selectMovie(id);
    return { message: 'Next movie set' };
  }
  @UseGuards(AdminGuard)
  @Post('start-rating-session/:id')
  async startRatingSession(@Param('id') id: number) {
    await this.adminService.startRatingSession(id);
    return { message: 'Rating session started' };
  }
  @UseGuards(AdminGuard)
  @Post('idle')
  async setIdle() {
    await this.adminService.setIdle();
    return { message: 'Idle mode set' };
  }

  @UseGuards(AdminGuard)
  @Get('averages')
  async getAverages() {
    return this.adminService.getAverages();
  }
  @Get('is-active')
  async isRatingSessionActive() {
    const isActive = await this.adminService.isRatingSessionActive();
    return { isActive };
  }
}