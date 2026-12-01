import { NestFactory } from '@nestjs/core';
import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ServerOptions } from 'socket.io';
import { AppModule } from './app.module';

// Socket.io adapter that applies the same CORS origins as the HTTP API.
// Done here (at runtime) rather than in the @WebSocketGateway decorator,
// because decorators run before .env is loaded.
class CorsIoAdapter extends IoAdapter {
  constructor(app: INestApplicationContext, private readonly origins: string[]) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      cors: { origin: this.origins, credentials: true },
    });
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Comma-separated list of allowed frontend origins.
  // Local default: Angular dev server. On the server: FRONTEND_URL in backend/.env.
  const origins = (process.env.FRONTEND_URL || 'http://localhost:4200')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin', 'X-Access-Code'],
    exposedHeaders: ['Authorization'],
    maxAge: 3600,
  });
  app.useWebSocketAdapter(new CorsIoAdapter(app, origins));

  // 3000 by default; nginx proxies to it in production
  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`Backend running on port ${port}, CORS allowed for: ${origins.join(', ')}`);
}
bootstrap();
