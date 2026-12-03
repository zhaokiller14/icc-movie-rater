import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MoviesModule } from './movies/movies.module';
import { RatingsModule } from './ratings/ratings.module';
import { UsersModule } from './users/users.module';
import { AdminModule } from './admin/admin.module';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { EventsModule } from './events/events.module';
import { IpThrottlerGuard } from './auth/ip-throttler.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      url : process.env.DATABASE_URL,
      entities: [__dirname + '/**/*.entity{.ts,.js}'],
      synchronize: true,
      // Logging every query slows things down under load; set DB_LOGGING=true to debug
      logging: process.env.DB_LOGGING === 'true' ? true : ['error', 'warn'],
    }),
    // Default: 1000 requests/min per client IP, because many attendees can share one
    // mobile-carrier IP. Code checks and votes have their own 200/min limits.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 1000 }]),
    EventsModule,
    MoviesModule,
    RatingsModule,
    UsersModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: IpThrottlerGuard }],
})
// CORS is configured once in main.ts, driven by FRONTEND_URL
export class AppModule {}
