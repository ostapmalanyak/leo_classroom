import { formatDate } from '@angular/common';
import { inject, Pipe, PipeTransform } from '@angular/core';
import { LanguageService } from '../services/language-service';

/**
 * The app's `date` pipe: Angular's, but in the language the app is shown in ("Tuesday" in English,
 * "Dienstag" in German). Angular's own pipe takes the locale fixed at startup (`de-AT`), so every date stayed
 * German. Same name and same arguments, so a component imports this class instead and its template is unchanged.
 */
@Pipe({
  name: 'date',
  standalone: true,
  pure: false
})
export class DatePipe implements PipeTransform {
  private readonly lang = inject(LanguageService);

  public transform(value: Date | string | number | null | undefined, format = 'mediumDate', timezone?: string): string | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }

    return formatDate(value, format, this.lang.dateLocale(), timezone);
  }
}
