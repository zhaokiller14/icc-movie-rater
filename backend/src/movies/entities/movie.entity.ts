import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class Movie {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  title: string;

  @Column({ default: false })
  isCurrent: boolean; // For current screening

  // Persisted so a backend restart mid-session doesn't close rating
  @Column({ default: false })
  isRatingOpen: boolean;
}
