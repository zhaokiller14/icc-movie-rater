import { Component, OnInit, OnDestroy, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, Subscription, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { ApiService, Movie, RatingData } from '../services/api.service';
import { SocketService } from '../services/socket.service';

interface SyncState {
  isActive: boolean;
  movie: Movie | null;
  hasRated: boolean;
}

@Component({
  selector: 'app-rating',
  templateUrl: './rating.component.html',
  styleUrls: ['./rating.component.css'],
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule]
})
export class RatingComponent implements OnInit, OnDestroy {
  // State
  rating = signal(0);
  hoveredRating = signal(0);
  currentMovie = signal<Movie | null>(null);
  isSubmitting = signal(false);
  hasSubmitted = signal(false);
  hasAlreadyRated = signal(false);
  ratingCount = signal(0);
  userCode = signal('');
  posterUrl = signal('');

  // This is the SINGLE source of truth for which screen to show
  currentView = signal<'idle' | 'rating' | 'submitted' | 'waiting'>('waiting');

  private socketService = inject(SocketService);
  private apiService = inject(ApiService);

  // Every trigger (init, socket event, reconnect, tab refocus) asks the server
  // for the full state. switchMap drops stale responses so the latest wins.
  private sync$ = new Subject<void>();
  private syncSub?: Subscription;
  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.requestSync();
  };

  constructor(private route: ActivatedRoute, private router: Router) {}

  ngOnInit(): void {
    const code = localStorage.getItem('userCode');
    if (!code) {
      this.router.navigate(['/']);
      return;
    }
    this.userCode.set(code);
    // Extra history entry so the back button stays on the rating screen
    // (works with hash URLs: duplicates the current #/rating address)
    history.pushState(null, '', location.href);

    this.syncSub = this.sync$
      .pipe(switchMap(() => this.fetchState()))
      .subscribe(state => this.applyState(state));

    this.socketService.connect();
    this.setupSocketListeners();
    document.addEventListener('visibilitychange', this.onVisibility);

    this.requestSync();
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.syncSub?.unsubscribe();
    this.socketService.disconnect();
  }

  private requestSync(): void {
    this.sync$.next();
  }

  private fetchState() {
    return forkJoin({
      isActive: this.apiService.isRatingSessionActive().pipe(
        map(r => r.isActive),
        catchError(() => of(false))
      ),
      movie: this.apiService.getCurrentMovie().pipe(
        map(m => m ?? null),
        catchError(() => of(null))
      ),
    }).pipe(
      switchMap(({ isActive, movie }) => {
        // Vote status only matters while rating is open; skipping it otherwise
        // halves the requests every phone sends after each admin action
        if (!movie || !isActive) return of<SyncState>({ isActive, movie, hasRated: false });
        return this.apiService.userHasRated(this.userCode(), movie.id).pipe(
          // Backend rejects duplicates anyway, so on error let them try
          catchError(() => of(false)),
          map(hasRated => ({ isActive, movie, hasRated }))
        );
      })
    );
  }

  private applyState({ isActive, movie, hasRated }: SyncState): void {
    if (movie?.id !== this.currentMovie()?.id) {
      this.resetRatingState();
    }
    this.currentMovie.set(movie);

    if (!movie) {
      this.currentView.set('waiting');
      return;
    }

    this.posterUrl.set('/posters/' + movie.id + '.jpg');

    this.hasAlreadyRated.set(hasRated);
    this.hasSubmitted.set(hasRated);

    // Rating closed (admin pressed idle/screening) wins over "submitted",
    // so everyone moves to the screening screen together
    if (!isActive) {
      this.currentView.set('idle');
    } else {
      this.loadRatingCount(movie.id);
      this.currentView.set(hasRated ? 'submitted' : 'rating');
    }
  }

  private setupSocketListeners(): void {
    // Any admin state change → resync from the server
    this.socketService.onConnect(() => this.requestSync());
    this.socketService.onMovieSelected(() => this.requestSync());
    this.socketService.onStartRatingSession(() => this.requestSync());
    this.socketService.onIdle(() => this.requestSync());

    // Real-time rating count update
    this.socketService.onRatingCountUpdate((movieId: number, count: number) => {
      if (this.currentMovie()?.id === movieId) {
        this.ratingCount.set(count);
      }
    });
  }

  private resetRatingState(): void {
    this.hasSubmitted.set(false);
    this.hasAlreadyRated.set(false);
    this.rating.set(0);
    this.hoveredRating.set(0);
    this.ratingCount.set(0);
  }

  private loadRatingCount(movieId: number): void {
    this.apiService.getNumberOfRatingsForMovie(movieId).subscribe({
      next: (count) => this.ratingCount.set(count),
      error: () => {}
    });
  }

  handleSubmit(): void {
    if (this.hasAlreadyRated() || this.rating() === 0 || !this.currentMovie() || this.isSubmitting()) return;

    this.isSubmitting.set(true);
    const ratingData: RatingData = {
      value: this.rating(),
      userCode: this.userCode()
    };

    this.apiService.submitRating(this.currentMovie()!.id, ratingData).subscribe({
      next: () => {
        this.hasSubmitted.set(true);
        this.hasAlreadyRated.set(true);
        this.isSubmitting.set(false);
        this.currentView.set('submitted');
      },
      error: (err) => {
        this.isSubmitting.set(false);
        const message: string = err.error?.message ?? '';
        if (err.status === 400 && message.includes('already rated')) {
          this.hasAlreadyRated.set(true);
          this.hasSubmitted.set(true);
          this.currentView.set('submitted');
        } else if (err.status === 400 && message.includes('closed')) {
          alert('Rating for this movie is closed.');
          this.requestSync();
        } else if (err.status === 429) {
          alert('Too many attempts. Please wait a moment and try again.');
        } else {
          alert('Submission failed. Try again.');
        }
      }
    });
  }

  // Star interaction
  setRating(value: number): void {
    if (!this.hasAlreadyRated()) this.rating.set(value);
  }
  setHoveredRating(value: number): void {
    if (!this.hasAlreadyRated()) this.hoveredRating.set(value);
  }
  clearHoveredRating(): void {
    if (!this.hasAlreadyRated()) this.hoveredRating.set(0);
  }

  getStarState(starIndex: number): 'full' | 'half' | 'empty' {
    if (this.hasAlreadyRated()) return 'empty';
    const effective = this.hoveredRating() || this.rating();
    if (effective >= starIndex) return 'full';
    if (effective === starIndex - 0.5) return 'half';
    return 'empty';
  }
}
