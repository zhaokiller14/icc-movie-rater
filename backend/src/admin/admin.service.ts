import { Injectable } from '@nestjs/common';
import { MoviesService } from '../movies/movies.service';
import { RatingsService } from '../ratings/ratings.service';
import { EventsGateway, SessionSnapshot } from '../events/events.gateway';

@Injectable()
export class AdminService {
  constructor(
    private moviesService: MoviesService,
    private ratingsService: RatingsService,
    private eventsGateway: EventsGateway,
  ) {}

  async selectMovie(movieId: number): Promise<void> {
    await this.moviesService.setCurrent(movieId);
    this.eventsGateway.broadcastMovieSelected(movieId, await this.snapshot());
  }

  // Session state lives in the DB (Movie.isRatingOpen) so it survives restarts
  async startRatingSession(movieId: number): Promise<void> {
    await this.moviesService.openRating(movieId);
    this.eventsGateway.broadcastStartRatingSession(movieId, await this.snapshot(true));
  }

  async setIdle(): Promise<void> {
    await this.moviesService.closeRating();
    this.eventsGateway.broadcastIdle(await this.snapshot());
  }

  private async snapshot(withCount = false): Promise<SessionSnapshot> {
    const current = await this.moviesService.findCurrent();
    const isActive = await this.moviesService.isRatingOpenForCurrent();
    const movie = current ? { id: current.id, title: current.title } : null;
    const ratingCount =
      withCount && movie ? await this.ratingsService.getNumberOfRatingsForMovie(movie.id) : undefined;
    return { movie, isActive, ratingCount };
  }

  async getAverages(): Promise<{ movieId: number; average: number }[]> {
    return this.ratingsService.getAllAverages();
  }

  async isRatingSessionActive(): Promise<boolean> {
    return this.moviesService.isRatingOpenForCurrent();
  }
}
