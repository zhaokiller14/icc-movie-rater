import { HttpInterceptorFn } from '@angular/common/http';
import { environment } from '../environment/environment';

// Attaches the logged-in code to API requests. The backend's AdminGuard uses it
// to allow admin-only routes; for regular attendees it is simply ignored.
export const accessCodeInterceptor: HttpInterceptorFn = (req, next) => {
  const code = localStorage.getItem('userCode');
  if (code && req.url.startsWith(environment.apiUrl)) {
    req = req.clone({ setHeaders: { 'X-Access-Code': code } });
  }
  return next(req);
};
