import { Component, HostListener, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import * as QRCode from 'qrcode';
import { ApiService, KioskStats } from '../services/api.service';

type KioskState = 'loading' | 'waiting' | 'scanned' | 'empty' | 'offline';

/**
 * Entrance screen: shows one QR code at a time. Each QR logs a guest in with a
 * fresh attendee code (https://<site>/?c=CODE). The screen moves on by itself as
 * soon as the code is used; staff can also press Space/Enter or tap to skip.
 * Codes are handed out by the server, so two kiosks never show the same code.
 */
@Component({
  selector: 'app-kiosk',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './kiosk.component.html',
})
export class KioskComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);

  state = signal<KioskState>('loading');
  qrDataUrl = signal<string>('');
  stats = signal<KioskStats | null>(null);

  private code: string | null = null;
  private busy = false;
  private pollTimer?: ReturnType<typeof setInterval>;
  private statsTimer?: ReturnType<typeof setInterval>;
  private advanceTimer?: ReturnType<typeof setTimeout>;
  private wakeLock: any = null;

  ngOnInit(): void {
    this.nextCode();
    this.loadStats();
    this.pollTimer = setInterval(() => this.checkClaimed(), 1500);
    this.statsTimer = setInterval(() => this.loadStats(), 5000);
    this.keepScreenOn();
  }

  ngOnDestroy(): void {
    clearInterval(this.pollTimer);
    clearInterval(this.statsTimer);
    clearTimeout(this.advanceTimer);
    this.wakeLock?.release?.().catch(() => undefined);
  }

  // Staff controls: Space / Enter / → skip to a new code
  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if ([' ', 'Enter', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      this.skip();
    }
  }

  skip(): void {
    clearTimeout(this.advanceTimer);
    this.nextCode();
  }

  private nextCode(): void {
    if (this.busy) return;
    this.busy = true;
    this.api.kioskNext().subscribe({
      next: async ({ code }) => {
        this.code = code;
        if (!code) {
          this.state.set('empty');
        } else {
          const url = `${window.location.origin}/?c=${code}`;
          this.qrDataUrl.set(await QRCode.toDataURL(url, { width: 720, margin: 1, errorCorrectionLevel: 'M' }));
          this.state.set('waiting');
        }
        this.busy = false;
        this.loadStats();
      },
      error: () => {
        this.busy = false;
        this.state.set('offline');
        // Try again shortly; the screen recovers by itself when the connection returns
        this.advanceTimer = setTimeout(() => this.nextCode(), 3000);
      },
    });
  }

  private checkClaimed(): void {
    if (this.state() !== 'waiting' || !this.code || this.busy) return;
    const shown = this.code;
    this.api.kioskStatus(shown).subscribe({
      next: ({ claimed }) => {
        if (claimed && this.code === shown && this.state() === 'waiting') {
          this.state.set('scanned');
          this.advanceTimer = setTimeout(() => this.nextCode(), 1200);
        }
      },
      error: () => undefined, // transient; next poll retries
    });
  }

  private loadStats(): void {
    this.api.kioskStats().subscribe({ next: (s) => this.stats.set(s), error: () => undefined });
  }

  // Stop a tablet/laptop from dimming or sleeping while the kiosk is open
  private async keepScreenOn(): Promise<void> {
    try {
      this.wakeLock = await (navigator as any).wakeLock?.request('screen');
    } catch {
      // not supported or denied; harmless
    }
  }
}
