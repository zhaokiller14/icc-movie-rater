import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { isAdminCode } from '../auth/access-code';

const ADMIN_ROOM = 'admins';

// CORS for sockets is configured in main.ts (CorsIoAdapter) from FRONTEND_URL
@WebSocketGateway({
  transports: ['websocket', 'polling'],  // polling fallback for networks that block WebSockets
  allowEIO3: true  // For Socket.io v2/v3 compatibility
})
export class EventsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(private readonly dataSource: DataSource) {}

  // Clients send their code in the handshake (socket.io `auth`); admins join a
  // private room that receives live averages. Re-runs on every reconnect.
  async handleConnection(client: Socket) {
    try {
      if (await isAdminCode(this.dataSource, client.handshake.auth?.accessCode)) {
        client.join(ADMIN_ROOM);
      }
    } catch {
      // DB hiccup: treat as a regular client
    }
  }

  broadcastMovieSelected(movieId: number) {
    this.server.emit('movieSelected', { movieId });
  }

  broadcastStartRatingSession(movieId: number) {
    this.server.emit('startRatingSession', { movieId });
  }

  broadcastIdle() {
    this.server.emit('idle');
  }

  // Averages are results: admins only, so attendees can't see them live
  broadcastRatingUpdate(movieId: number, average: number) {
    this.server.to(ADMIN_ROOM).emit('ratingUpdate', { movieId, average });
  }

  // Vote counts stay public (shown on the attendee rating screen)
  broadcastRatingCountUpdate(movieId: number, ratingCount: number) {
    this.server.emit('ratingCountUpdate', { movieId, ratingCount });
  }

  broadcastRatingClear() {
    this.server.emit('ratingClear');
  }
}
