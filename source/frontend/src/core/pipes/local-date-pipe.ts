import { formatDate } from '@angular/common';
import { inject, Pipe, PipeTransform } from '@angular/core';
import { LanguageService } from '../services/language-service';

/**
 * Angular's `date` pipe, in the language the app is shown in: "Tuesday" in English, "Dienstag" in German.
 * The built-in pipe takes the locale fixed at startup, so every date stayed German. Use this one for
 * every date in a template.
 */
@Pipe({
  name: 'localDate',
  standalone: true,
  pure: false
})
export class LocalDatePipe implements PipeTransform {
  private readonly lang = inject(LanguageService);

  public transform(value: Date | string | number | null | undefined, format = 'mediumDate'): string | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }

    return formatDate(value, format, this.lang.dateLocale());
  }
}
