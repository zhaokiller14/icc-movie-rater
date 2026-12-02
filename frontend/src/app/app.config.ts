import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';

import { routes } from './app.routes';
import { accessCodeInterceptor } from './services/access-code.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Hash URLs (/#/rating) need no server rewrite rules on Amplify
    provideRouter(routes, withHashLocation()),
    provideHttpClient(withInterceptors([accessCodeInterceptor])),
  ]
};
