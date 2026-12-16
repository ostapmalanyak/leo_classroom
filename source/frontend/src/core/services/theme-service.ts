import { Injectable, signal } from '@angular/core';

/**
 * Persists the user's light/dark theme choice in this browser and keeps
 * `data-theme="light"` on `<html>` in sync so every view updates immediately.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly lightMode = signal(this.readSavedTheme() === 'light');

  constructor() {
    this.apply(this.lightMode());
  }

  setLightMode(light: boolean): void {
    this.lightMode.set(light);
    this.apply(light);
    try {
      localStorage.setItem('leo-theme', light ? 'light' : 'dark');
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
  }

  toggle(): void {
    this.setLightMode(!this.lightMode());
  }

  private readSavedTheme(): string | null {
    try {
      return localStorage.getItem('leo-theme');
    } catch {
      return null;
    }
  }

  private apply(light: boolean): void {
    if (light) {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      document.cookie = `leo-theme=${light ? 'light' : 'dark'}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // Ignore cookie errors in restricted browsing contexts.
    }
  }
}
