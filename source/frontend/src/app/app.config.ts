import {
  ApplicationConfig,
  DEFAULT_CURRENCY_CODE,
  inject,
  LOCALE_ID,
  provideAppInitializer,
  provideZonelessChangeDetection
} from '@angular/core';
import { PreloadAllModules, provideRouter, withComponentInputBinding, withPreloading } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideDateFnsAdapter } from '@angular/material-date-fns-adapter';
import { registerLocaleData } from '@angular/common';
import localeDeAt from '@angular/common/locales/de-AT';
import {
  AutoRefreshTokenService,
  createInterceptorCondition,
  includeBearerTokenInterceptor,
  INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
  IncludeBearerTokenCondition,
  provideKeycloak,
  UserActivityService,
  withAutoRefreshToken
} from 'keycloak-angular';
import { routes } from './app.routes';
import { backendOrigin, keycloakConfig } from '../core/auth/auth-config';
import { loadingInterceptor } from '../core/services/loading-service';
import { ScrollHints } from '../core/services/scroll-hints';

registerLocaleData(localeDeAt, 'de-AT');

/**
 * Built after `loadRuntimeConfig` has run: the Keycloak provider and the bearer-token interceptor both need
 * the deployment's URLs at construction time, and those are only known once `/config.json` has been read.
 */
export function createAppConfig(): ApplicationConfig {
  const backendBearerCondition = createInterceptorCondition<IncludeBearerTokenCondition>({
    urlPattern: new RegExp(`^${backendOrigin().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/.*)?$`, 'i')
  });

  return {
    providers: [
      provideKeycloak({
        config: keycloakConfig(),
        initOptions: {
          onLoad: 'check-sso',
          // PKCE belongs to the standard flow; the implicit flow this realm requires has no code to protect
          flow: keycloakConfig().flow,
          ...(keycloakConfig().flow === 'standard' ? { pkceMethod: 'S256' as const } : {}),
          silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`
        },
        features: [
          // sessionTimeout is the idle window, in milliseconds. It was 60_000 - one minute - which logged
          // people out while they read the page they had just asked for.
          // The implicit flow has no refresh token, so updateToken() always throws when the realm's short
          // access token (5 min) runs out, and the library then runs this action. 'logout' ended every
          // session after 5 minutes. 'login' with prompt=none instead asks Keycloak for a fresh token and
          // comes straight back to this page while the Keycloak SSO session lives; if it is gone, the user
          // lands on the normal login page.
          withAutoRefreshToken({
            onInactivityTimeout: 'login',
            loginOptions: { prompt: 'none', redirectUri: window.location.href },
            sessionTimeout: keycloakConfig().sessionTimeoutMinutes * 60_000
          })
        ],
        // withAutoRefreshToken depends on these two and does not provide them itself; without them the
        // Keycloak app initializer fails with NG0201 and nothing renders
        providers: [AutoRefreshTokenService, UserActivityService]
      }),
      {
        provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
        useValue: [backendBearerCondition]
      },
      provideZonelessChangeDetection(),
      // Every page is fetched in the background once the app is up, so opening one for the first time does
      // not light the global bar for the download before the page shows its own bar for its data.
      provideRouter(routes, withComponentInputBinding(), withPreloading(PreloadAllModules)),
      provideHttpClient(withInterceptors([loadingInterceptor, includeBearerTokenInterceptor])),
      provideDateFnsAdapter(),
      provideAppInitializer(() => inject(ScrollHints).start()),
      // The interface is English and there is no translation system, but the users are at an Austrian
      // school: dates, numbers and the euro amounts below read natively in de-AT. Change this one line to
      // 'en-US' to format the American way; nothing else depends on it.
      { provide: LOCALE_ID, useValue: 'de-AT' },
      { provide: DEFAULT_CURRENCY_CODE, useValue: 'EUR' }
    ]
  };
}
