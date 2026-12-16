import { Component, DestroyRef, effect, inject } from '@angular/core';
import { AppShell } from './shell/app-shell/app-shell';
import { PublicLanding } from './public/public-landing/public-landing';
import { SessionService } from '../core/auth/session-service';
import { MeService } from '../core/services/me-service';
import { PrankService } from '../core/services/prank-service';

@Component({
  selector: 'app-root',
  imports: [AppShell, PublicLanding],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  protected readonly session = inject(SessionService);

  private readonly me = inject(MeService);
  private readonly prank = inject(PrankService);
  private readonly destroyRef = inject(DestroyRef);

  public constructor() {
    // Applies the server-delivered prank stylesheet when the account is punished (enforced & guarded)
    // or when a teacher toggles their local preview.
    effect(() => {
      const account = this.me.value();
      const enforced = account?.uglyUi === true;
      const preview = account?.canPrank === true && this.prank.preview();
      void this.prank.syncUi(enforced || preview, enforced);
    });

    // Periodically re-sync with /api/me so a teacher turning prank mode on or off takes effect
    // without requiring a manual page reload.
    const pollId = window.setInterval(() => {
      if (this.me.value() !== null && document.visibilityState === 'visible') {
        void this.me.reload();
      }
    }, 30_000);

    const onVisibility = (): void => {
      if (this.me.value() !== null && document.visibilityState === 'visible') {
        void this.me.reload();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    this.destroyRef.onDestroy(() => {
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }
}
