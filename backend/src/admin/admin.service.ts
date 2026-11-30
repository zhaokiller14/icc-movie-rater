import { Injectable } from '@nestjs/common';
import { MoviesService } from '../movies/movies.service';
import { RatingsService } from '../ratings/ratings.service';
import { EventsGateway } from '../events/events.gateway';

@Injectable()
export class AdminService {
  constructor(
    private moviesService: MoviesService,
    private ratingsService: RatingsService,
    private eventsGateway: EventsGateway,
  ) {}

  async selectMovie(movieId: number): Promise<void> {
    await this.moviesService.setCurrent(movieId);
    this.eventsGateway.broadcastMovieSelected(movieId);
  }

  // Session state lives in the DB (Movie.isRatingOpen) so it survives restarts
  async startRatingSession(movieId: number): Promise<void> {
    await this.moviesService.openRating(movieId);
    this.eventsGateway.broadcastStartRatingSession(movieId);
  }

  async setIdle(): Promise<void> {
    await this.moviesService.closeRating();
    this.eventsGateway.broadcastIdle();
  }

  async getAverages(): Promise<{ movieId: number; average: number }[]> {
    return this.ratingsService.getAllAverages();
  }

  async isRatingSessionActive(): Promise<boolean> {
    return this.moviesService.isRatingOpenForCurrent();
  }
}
