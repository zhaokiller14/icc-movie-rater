import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Movie } from './entities/movie.entity';
import { CreateMovieDto } from './dto/create-movie.dto';

interface SessionState {
  current: Movie | null;
  openMovieId: number | null;
}

@Injectable()
export class MoviesService {
  // Every phone asks "which film, is rating open?" after each admin action, so
  // the answer is kept in memory and only reloaded after a change. Safe because
  // the backend runs as a single process (pm2 fork, 1 instance) and every change
  // goes through this service; the DB stays the source of truth across restarts.
  private state: Promise<SessionState> | null = null;
  private version = 0;

  constructor(
    @InjectRepository(Movie)
    private movieRepo: Repository<Movie>,
  ) {}

  /** Current film and the film open for rating, cached until the next change. */
  getSessionState(): Promise<SessionState> {
    if (!this.state) {
      const version = this.version;
      const loading = this.movieRepo
        .find({ where: [{ isCurrent: true }, { isRatingOpen: true }] })
        .then(rows => ({
          current: rows.find(m => m.isCurrent) ?? null,
          openMovieId: rows.find(m => m.isRatingOpen)?.id ?? null,
        }));
      this.state = loading;
      // Don't keep a failed load, or one that raced with a change
      loading.then(
        () => {
          if (this.version !== version && this.state === loading) this.state = null;
        },
        () => {
          if (this.state === loading) this.state = null;
        },
      );
    }
    return this.state;
  }

  private invalidate(): void {
    this.version++;
    this.state = null;
  }

  async create(createMovieDto: CreateMovieDto): Promise<Movie> {
    const movie = this.movieRepo.create(createMovieDto);
    return this.movieRepo.save(movie);
  }

  async findAll(): Promise<Movie[]> {
    return this.movieRepo.find();
  }

  async findCurrent(): Promise<Movie | null> {
    return (await this.getSessionState()).current;
  }

  // Selecting a movie also closes any open rating session
  async setCurrent(movieId?: number): Promise<void> {
    this.invalidate();
    try {
      await this.movieRepo
      .createQueryBuilder()
      .update(Movie)
      .set({ isCurrent: false, isRatingOpen: false })
      .execute();

      if (movieId) {
        await this.movieRepo.update(movieId, { isCurrent: true });
      }
    } finally {
      this.invalidate();
    }
  }

  async openRating(movieId: number): Promise<void> {
    const movie = await this.movieRepo.findOneBy({ id: movieId });
    if (!movie) {
      throw new NotFoundException('Movie not found');
    }
    await this.closeRating();
    this.invalidate();
    try {
      await this.movieRepo.update(movieId, { isRatingOpen: true });
    } finally {
      this.invalidate();
    }
  }

  async closeRating(): Promise<void> {
    this.invalidate();
    try {
      await this.movieRepo
        .createQueryBuilder()
        .update(Movie)
        .set({ isRatingOpen: false })
        .execute();
    } finally {
      this.invalidate();
    }
  }

  // True only when the movie on screen is the one open for rating
  async isRatingOpenForCurrent(): Promise<boolean> {
    const { current, openMovieId } = await this.getSessionState();
    return !!current && current.id === openMovieId;
  }

  /** Votes are accepted only for the film that is open for rating. */
  async isRatingOpenFor(movieId: number): Promise<boolean> {
    return (await this.getSessionState()).openMovieId === movieId;
  }

  async getTotalMovies(): Promise<number> {
    return this.movieRepo.count();
  }

  async resetAllMovies(): Promise<void> {
    await this.setCurrent();
  }
}