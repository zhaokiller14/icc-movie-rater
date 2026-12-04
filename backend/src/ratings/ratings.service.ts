import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Rating } from './entities/rating.entity';
import { CreateRatingDto } from './dto/create-rating.dto';
import { Movie } from '../movies/entities/movie.entity';
import { EventsGateway } from 'src/events/events.gateway';
import { UsersService } from 'src/users/users.service';
import { MoviesService } from '../movies/movies.service';

@Injectable()
export class RatingsService {
  constructor(
    @InjectRepository(Rating)
    private ratingRepo: Repository<Rating>,
    private usersService: UsersService,
    private dataSource: DataSource, // For queries
    private eventsGateway: EventsGateway,
    private moviesService: MoviesService,
  ) {}

  async create(movieId: number, createRatingDto: CreateRatingDto): Promise<{ id: number }> {
    if (!(await this.moviesService.isRatingOpenFor(movieId))) {
      throw new BadRequestException('Rating is closed for this movie');
    }
    const code = String(createRatingDto.userCode).trim().toUpperCase();

    // One round trip: insert only for a real attendee code; the unique
    // constraint turns a second vote (or a double tap) into "no row".
    const rows: { id: number }[] = await this.dataSource.query(
      `INSERT INTO rating (value, "userCode", "movieId")
       SELECT $1::numeric, $2::varchar, $3::int
        WHERE EXISTS (SELECT 1 FROM user_code WHERE code = $2::varchar)
       ON CONFLICT ON CONSTRAINT "UQ_rating_movie_user" DO NOTHING
       RETURNING id`,
      [createRatingDto.value, code, movieId],
    );
    if (rows.length === 0) {
      const known = await this.dataSource.query('SELECT 1 FROM user_code WHERE code = $1', [code]);
      throw new BadRequestException(
        known.length ? 'You have already rated this movie' : 'Invalid code',
      );
    }
    this.scheduleStatsBroadcast(movieId);
    return rows[0];
  }

  // ---- Live count/average updates --------------------------------------
  // With hundreds of votes in a few seconds, sending an update per vote to every
  // phone is wasteful; instead the totals are sent at most every 500 ms.
  private static readonly BROADCAST_EVERY_MS = 500;
  private pendingBroadcast = new Map<number, NodeJS.Timeout>();
  private countCache = new Map<number, { count: number; at: number }>();
  private countLoading = new Map<number, Promise<{ count: number; average: number }>>();

  private scheduleStatsBroadcast(movieId: number): void {
    if (this.pendingBroadcast.has(movieId)) return;
    const timer = setTimeout(async () => {
      this.pendingBroadcast.delete(movieId);
      try {
        const { count, average } = await this.getStats(movieId);
        this.eventsGateway.broadcastRatingUpdate(movieId, average);
        this.eventsGateway.broadcastRatingCountUpdate(movieId, count);
      } catch {
        // next vote schedules another broadcast; counts are also fetched on resync
      }
    }, RatingsService.BROADCAST_EVERY_MS);
    this.pendingBroadcast.set(movieId, timer);
  }

  private async getStats(movieId: number): Promise<{ count: number; average: number }> {
    const [row] = await this.dataSource.query(
      'SELECT count(*)::int AS count, avg(value) AS average FROM rating WHERE "movieId" = $1',
      [movieId],
    );
    const count = row?.count ?? 0;
    this.countCache.set(movieId, { count, at: Date.now() });
    return { count, average: parseFloat(row?.average) || 0 };
  }

  async getAverage(movieId: number): Promise<number> {
    const result = await this.ratingRepo
      .createQueryBuilder('rating')
      .select('AVG(value)', 'average')
      .where('rating.movieId = :movieId', { movieId })
      .getRawOne();
    return parseFloat(result.average) || 0;
  }

async getAllAverages(): Promise<{ movieId: number; average: number }[]> {
  const results = await this.ratingRepo
    .createQueryBuilder('rating')
    .select('rating.movieId, AVG(rating.value) as average')
    .groupBy('rating.movieId')  // Group by the actual column name
    .getRawMany();
  
  return results.map((r) => ({ 
    movieId: parseInt(r.movieId), 
    average: parseFloat(r.average) 
  }));
}
  async getTotalRatings(): Promise<number> {
  return this.ratingRepo.count();
}
async getRatingStatistics(): Promise<{
  overallAverage: number;
  uniqueUsersRated: number;
}> {
  const [averageResult, uniqueUsersResult] = await Promise.all([
    this.ratingRepo
      .createQueryBuilder('rating')
      .select('AVG(value)', 'overallAverage')
      .getRawOne(),
    this.ratingRepo
      .createQueryBuilder('rating')
      .select('COUNT(DISTINCT userCode)', 'uniqueUsers')
      .getRawOne(),
  ]);

  return {
    overallAverage: parseFloat(averageResult.overallAverage) || 0,
    uniqueUsersRated: parseInt(uniqueUsersResult.uniqueUsers) || 0,
  };
}

async getMoviesWithRatingCounts(): Promise<{ movieId: number; ratingCount: number }[]> {
  const results = await this.ratingRepo
    .createQueryBuilder('rating')
    .select('rating.movieId, COUNT(rating.id) as ratingCount')
    .groupBy('rating.movieId')
    .getRawMany();

  return results.map((r) => ({
    movieId: r.movieId,
    ratingCount: parseInt(r.ratingCount),
  }));
}

async clearAllRatings(): Promise<void> {
  await this.ratingRepo.clear();
  this.countCache.clear();
  await this.usersService.clearRatedMovies();
}

// Every phone asks for the count when rating opens; a 1 s old answer is fine
// (live updates follow over the socket)
async getNumberOfRatingsForMovie(movieId: number): Promise<number> {
  const cached = this.countCache.get(movieId);
  if (cached && Date.now() - cached.at < 1000) return cached.count;
  // Requests arriving together share one query
  let loading = this.countLoading.get(movieId);
  if (!loading) {
    loading = this.getStats(movieId).finally(() => this.countLoading.delete(movieId));
    this.countLoading.set(movieId, loading);
  }
  return (await loading).count;
}
}