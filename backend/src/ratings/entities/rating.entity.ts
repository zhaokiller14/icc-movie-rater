import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, Unique } from 'typeorm';
import { Movie } from '../../movies/entities/movie.entity';

// DB-level guarantee: one rating per code per movie, even under concurrent requests
@Entity()
@Unique('UQ_rating_movie_user', ['movie', 'userCode'])
export class Rating {
  @PrimaryGeneratedColumn()
  id: number;

  @Column('decimal', { precision: 2, scale: 1 }) // 0.5 to 5.0
  value: number;

  @ManyToOne(() => Movie, movie => movie.id)
  movie: Movie;

  @Column()
  userCode: string; // Tie to user's code
}
