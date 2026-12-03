import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from '../services/api.service';
import { clearQrCodeFromUrl, readQrCode } from '../services/qr-login';
import { CommonModule } from '@angular/common';
@Component({
  selector: 'app-welcome',
  templateUrl: './welcome.component.html',
  styleUrls: ['./welcome.component.css'],
  standalone: true,
  imports: [CommonModule]
})
export class WelcomeComponent implements OnInit {
  code: string = '';
  errorMessage: string = '';
  isChecking = false;

  constructor(private router: Router, private apiService: ApiService) {
    localStorage.removeItem('userCode');
  }

  // Scanned an entrance QR (…/?c=ABC123): log in straight away
  ngOnInit(): void {
    const qrCode = readQrCode();
    if (qrCode) {
      clearQrCodeFromUrl();
      this.code = qrCode;
      this.submit();
    }
  }

  handleSubmit(event: Event): void {
    event.preventDefault();
    this.submit();
  }

  private submit(): void {
    if (this.code.trim().length !== 6 || this.isChecking) return;
    this.errorMessage = '';
    this.isChecking = true;

    this.apiService.isValidUserCode(this.code).subscribe({
      next: (res) => {
        if (!res.isValid) {
          this.errorMessage = 'This code does not exist or has expired';
          this.isChecking = false;
          return;
        }

        localStorage.setItem('userCode', this.code);

        // Check if admin
        this.apiService.isAdmin(this.code).subscribe({
          next: (isAdmin) => {
            this.router.navigate([isAdmin ? '/admin' : '/rating']);
          },
          error: () => this.router.navigate(['/rating'])
        });
      },
      error: (err) => {
        this.errorMessage = err?.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : 'Network error. Try again.';
        this.isChecking = false;
      }
    });
  }

  updateCode(value: string): void {
    this.code = value.toUpperCase().slice(0, 6);
    this.errorMessage = '';
  }
}