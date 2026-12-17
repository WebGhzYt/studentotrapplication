import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { map } from 'rxjs';
import { isVercelHosted, resolveApiUrl, rewriteApiUrlsDeep } from './api-config';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.token();
  const isApi = req.url.startsWith('/api');
  const nextUrl = resolveApiUrl(req.url);

  let nextReq = req;
  if (nextUrl !== req.url || (token && isApi)) {
    nextReq = req.clone({
      url: nextUrl,
      ...(token && isApi ? { setHeaders: { Authorization: `Bearer ${token}` } } : {}),
    });
  }

  return next(nextReq).pipe(
    map((event) => {
      if (isVercelHosted() && event instanceof HttpResponse && event.body && typeof event.body === 'object') {
        return event.clone({ body: rewriteApiUrlsDeep(event.body) });
      }
      return event;
    })
  );
};
