import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { backendApiBaseUrl } from '../auth/auth-config';

/** One person a teacher can switch the broken interface on for. */
export interface PrankTarget {
  readonly studentId: string;
  readonly name: string;
  /** The directory address. Staff entries frequently have no name, so this is what identifies them. */
  readonly email: string | null;
  readonly schoolClass: string | null;
  readonly ugly: boolean;
}

const targetZod = z.object({
  studentId: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  class: z.string().nullable(),
  ugly: z.boolean()
});

/**
 * A teacher's control over the deliberately broken interface.
 *
 * The backend refuses both calls with a 404 for anyone who is not a teacher, so this service is not the
 * thing that protects the feature - it only carries the calls. `preview` is local: it flips the class on this
 * browser and is never sent anywhere, so a teacher can look without changing anyone's account.
 */
@Injectable({
  providedIn: 'root'
})
export class PrankService {
  private readonly http = inject(HttpClient);

  /** The teacher's own look at the broken interface. Not persisted, not a punishment. */
  public readonly preview = signal(false);

  private cssText: string | null = null;
  private styleFetch: Promise<string | null> | null = null;
  private sheet: CSSStyleSheet | null = null;
  private expectedRuleCount = 0;
  private active = false;
  private enforced = false;
  private guardInterval: number | null = null;
  private observer: MutationObserver | null = null;

  public async list(): Promise<PrankTarget[]> {
    const response = await firstValueFrom(
      this.http.get<unknown>(`${backendApiBaseUrl()}/prank`));

    return z.array(targetZod).parse(response)
      .map(target => ({
        studentId: target.studentId,
        name: target.name,
        email: target.email,
        schoolClass: target.class,
        ugly: target.ugly
      }));
  }

  public async set(studentId: string, ugly: boolean): Promise<PrankTarget> {
    const response = await firstValueFrom(
      this.http.put<unknown>(`${backendApiBaseUrl()}/prank/${encodeURIComponent(studentId)}`, { ugly }));
    const target = targetZod.parse(response);

    return {
      studentId: target.studentId,
      name: target.name,
      email: target.email,
      schoolClass: target.class,
      ugly: target.ugly
    };
  }

  /**
   * Applies or removes the prank stylesheet.
   *
   * When `enforced` is true (a punished student), the stylesheet is continuously guarded against DevTools
   * tampering: removing or disabling `adoptedStyleSheets`, deleting rules, or injecting inline styles on
   * `<html>`/`<body>` are all immediately reverted.
   */
  public async syncUi(shouldShow: boolean, enforced: boolean): Promise<void> {
    this.active = shouldShow;
    this.enforced = shouldShow && enforced;

    if (!shouldShow) {
      this.stopGuard();
      this.detachSheet();
      return;
    }

    const css = await this.loadCss();
    if (!this.active || css === null) {
      return;
    }

    this.ensureSheetAttached(css);

    if (this.enforced) {
      this.startGuard();
    } else {
      this.stopGuard();
    }
  }

  private async loadCss(): Promise<string | null> {
    if (this.cssText !== null) {
      return this.cssText;
    }

    this.styleFetch ??= firstValueFrom(
      this.http.get(`${backendApiBaseUrl()}/prank/style`, { responseType: 'text' })
    ).then(css => {
      this.cssText = css;
      return css;
    }).catch(() => {
      this.styleFetch = null;
      return null;
    });

    return this.styleFetch;
  }

  private ensureSheetAttached(css: string): void {
    const sheets = document.adoptedStyleSheets;
    const isIntact = this.sheet !== null
      && !this.sheet.disabled
      && this.sheet.cssRules.length === this.expectedRuleCount
      && sheets.length > 0
      && sheets[sheets.length - 1] === this.sheet;

    if (isIntact) {
      return;
    }

    const fresh = new CSSStyleSheet();
    fresh.replaceSync(css);
    this.expectedRuleCount = fresh.cssRules.length;

    const filtered = sheets.filter(s => s !== this.sheet);
    this.sheet = fresh;
    document.adoptedStyleSheets = [...filtered, fresh];
  }

  private detachSheet(): void {
    if (this.sheet === null) {
      return;
    }

    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== this.sheet);
    this.sheet = null;
    this.expectedRuleCount = 0;
  }

  private stripInlineOverrides(): void {
    if (document.documentElement.hasAttribute('style')) {
      document.documentElement.removeAttribute('style');
    }
    if (document.body?.hasAttribute('style')) {
      document.body.removeAttribute('style');
    }
  }

  private startGuard(): void {
    this.stripInlineOverrides();

    if (this.observer === null) {
      this.observer = new MutationObserver(() => {
        if (!this.enforced || this.cssText === null) {
          return;
        }
        this.stripInlineOverrides();
        this.ensureSheetAttached(this.cssText);
      });

      this.observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class']
      });
      if (document.body) {
        this.observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['style']
        });
      }
    }

    if (this.guardInterval === null) {
      this.guardInterval = window.setInterval(() => {
        if (!this.enforced || this.cssText === null) {
          return;
        }
        this.stripInlineOverrides();
        this.ensureSheetAttached(this.cssText);
      }, 250);
    }
  }

  private stopGuard(): void {
    if (this.guardInterval !== null) {
      window.clearInterval(this.guardInterval);
      this.guardInterval = null;
    }
    if (this.observer !== null) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}
