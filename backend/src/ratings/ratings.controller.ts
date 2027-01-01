import { UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { Throttle } from '@nestjs/throttler';
import { Controller, Post, Body, Param, UsePipes, ValidationPipe, Get, ParseIntPipe } from '@nestjs/common';
import { VOTE_LIMIT } from '../auth/rate-limits';
import { RatingsService } from './ratings.service';
import { CreateRatingDto } from './dto/create-rating.dto';
import { UsersService } from '../users/users.service';
import { EventsGateway } from '../events/events.gateway';

@Controller('ratings')
export class RatingsController {
  constructor(
    private readonly ratingsService: RatingsService,
    private readonly usersService: UsersService,
    private readonly eventsGateway: EventsGateway,
  ) {}
  @UseGuards(AdminGuard)
  @Post('clear')
  async clearRatings() {
    const result = await this.ratingsService.clearAllRatings();
    this.eventsGateway.broadcastRatingClear();
    return result;
  }
  // Code check, duplicate check and insert happen in one query (RatingsService.create)
  @Throttle(VOTE_LIMIT)
  @Post(':movieId')
  @UsePipes(new ValidationPipe({ transform: true }))
  async create(@Param('movieId', ParseIntPipe) movieId: number, @Body() createRatingDto: CreateRatingDto) {
    return this.ratingsService.create(movieId, createRatingDto);
  }

  @Get('number/:movieId')
  async getNumberOfRatingsForMovie(@Param('movieId', ParseIntPipe) movieId: number) {
    return this.ratingsService.getNumberOfRatingsForMovie(movieId);
  }

}