import { Injectable } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { environment } from '../environment/environment';

/** State the server pushes with admin events (backend SessionSnapshot). */
export interface SessionSnapshot {
  movie: { id: number; title: string } | null;
  isActive: boolean;
  ratingCount?: number;
}

@Injectable({
  providedIn: 'root'
})
export class SocketService {
  private socket: Socket | null = null;
  private baseUrl = environment.apiUrl;

  connect(): void {
    if (!this.socket) {
      this.socket = io(this.baseUrl, {
        transports: ['websocket','polling'],
        // Admin codes join the private room that receives live averages.
        // A function so it's re-read on every reconnect.
        auth: (cb) => cb({ accessCode: localStorage.getItem('userCode') ?? '' }),
      });
    }
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  onMovieSelected(callback: (movieId: number) => void): void {
    if (this.socket) {
      this.socket.on('movieSelected', (data: { movieId: number }) => {
        callback(data.movieId);
      });
    }
  }

  /**
   * Admin actions (movieSelected, startRatingSession, idle) with the state the
   * server sent along. `state` is null if the server sent none (older backend).
   */
  onSessionEvent(callback: (state: SessionSnapshot | null) => void): void {
    if (!this.socket) return;
    for (const event of ['movieSelected', 'startRatingSession', 'idle']) {
      this.socket.on(event, (data?: Partial<SessionSnapshot>) => {
        callback(data && 'isActive' in data ? (data as SessionSnapshot) : null);
      });
    }
  }

  onIdle(callback: () => void): void {
    if (this.socket) {
      this.socket.on('idle', callback);
    }
  }

  onRatingUpdate(callback: (movieId: number, average: number) => void): void {
    if (this.socket) {
      this.socket.on('ratingUpdate', (data: { movieId: number; average: number }) => {
        callback(data.movieId, data.average);
      });
    }
  }
  onRatingCountUpdate(callback: (movieId: number, ratingCount: number) => void): void {
    if (this.socket) {
      this.socket.on('ratingCountUpdate', (data: { movieId: number; ratingCount: number }) => {
        callback(data.movieId, data.ratingCount);
      });
    }
  }
 
  // Fires on first connect AND on every reconnect (e.g. phone wakes from sleep)
  onConnect(callback: () => void): void {
    if (this.socket) {
      this.socket.on('connect', callback);
    }
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  onStartRatingSession(callback: (movieId: number) => void): void {
    if (this.socket) {
      this.socket.on('startRatingSession', (data: { movieId: number }) => {
        callback(data.movieId);
      });
    }
  }
}