import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { MoviesModule } from 'src/movies/movies.module';
import { RatingsModule } from 'src/ratings/ratings.module';
import { EventsModule } from '../events/events.module';

@Module({
  controllers: [AdminController],
  providers: [AdminService],
  imports: [MoviesModule, RatingsModule, EventsModule],
  exports: [AdminService],

})
export class AdminModule {}
