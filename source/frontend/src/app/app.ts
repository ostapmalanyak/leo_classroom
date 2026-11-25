import { Component, effect, inject } from '@angular/core';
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

  public constructor() {
    // One class on <html> switches every rule of the deliberately broken interface on. It comes from the
    // account row for a punished user, or from a teacher's local preview, which is never sent anywhere.
    effect(() => {
      const ugly = this.prank.preview() || this.me.value()?.uglyUi === true;
      document.documentElement.classList.toggle('ugly-ui', ugly);
    });
  }
}
