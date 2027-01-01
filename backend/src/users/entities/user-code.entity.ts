import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class UserCode {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true, length: 6 })
  code: string;

  @Column('simple-array', { nullable: true }) // Array of movie IDs rated
  ratedMovies: number[];

  @Column({ default: false })
  isAdmin: boolean;

  // Set when the entrance kiosk shows this code's QR (so two kiosks never show the same one)
  @Column({ type: 'timestamptz', nullable: true })
  issuedAt: Date | null;

  // Set on the first successful login with this code (QR scan or typed)
  @Column({ type: 'timestamptz', nullable: true })
  claimedAt: Date | null;
}
