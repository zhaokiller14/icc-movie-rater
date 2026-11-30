import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Movie } from './entities/movie.entity';
import { CreateMovieDto } from './dto/create-movie.dto';

@Injectable()
export class MoviesService {
  constructor(
    @InjectRepository(Movie)
    private movieRepo: Repository<Movie>,
  ) {}

  async create(createMovieDto: CreateMovieDto): Promise<Movie> {
    const movie = this.movieRepo.create(createMovieDto);
    return this.movieRepo.save(movie);
  }

  async findAll(): Promise<Movie[]> {
    return this.movieRepo.find();
  }

  async findCurrent(): Promise<Movie | null> {
    return this.movieRepo.findOne({ where: { isCurrent: true } });
  }

  // Selecting a movie also closes any open rating session
  async setCurrent(movieId?: number): Promise<void> {
    await this.movieRepo
      .createQueryBuilder()
      .update(Movie)
      .set({ isCurrent: false, isRatingOpen: false })
      .execute();

    if (movieId) {
      await this.movieRepo.update(movieId, { isCurrent: true });
    }
  }

  async openRating(movieId: number): Promise<void> {
    const movie = await this.movieRepo.findOneBy({ id: movieId });
    if (!movie) {
      throw new NotFoundException('Movie not found');
    }
    await this.closeRating();
    await this.movieRepo.update(movieId, { isRatingOpen: true });
  }

  async closeRating(): Promise<void> {
    await this.movieRepo
      .createQueryBuilder()
      .update(Movie)
      .set({ isRatingOpen: false })
      .execute();
  }

  // True only when the movie on screen is the one open for rating
  async isRatingOpenForCurrent(): Promise<boolean> {
    const count = await this.movieRepo.count({
      where: { isCurrent: true, isRatingOpen: true },
    });
    return count > 0;
  }

  async getTotalMovies(): Promise<number> {
    return this.movieRepo.count();
  }

  async resetAllMovies(): Promise<void> {
    await this.setCurrent();
  }
}