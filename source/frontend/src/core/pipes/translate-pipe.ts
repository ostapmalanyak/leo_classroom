import { inject, Pipe, PipeTransform } from '@angular/core';
import { LanguageService } from '../services/language-service';

@Pipe({
  name: 't',
  standalone: true,
  pure: false
})
export class TranslatePipe implements PipeTransform {
  private readonly lang = inject(LanguageService);

  public transform(value: string, params?: Record<string, string | number>): string {
    return this.lang.t(value, params);
  }
}
