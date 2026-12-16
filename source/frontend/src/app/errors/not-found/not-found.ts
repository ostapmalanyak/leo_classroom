import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink, MatButton, MatIcon, TranslatePipe],
  template: `
    <div class="error-page">
      <mat-icon>search_off</mat-icon>
      <h1>{{ 'Page not found' | t }}</h1>
      <p>{{ 'The page you are looking for does not exist.' | t }}</p>
      <a mat-raised-button color="primary" routerLink="/">{{ 'Go home' | t }}</a>
    </div>
  `,
  styleUrl: './not-found.scss'
})
export class NotFound {}
