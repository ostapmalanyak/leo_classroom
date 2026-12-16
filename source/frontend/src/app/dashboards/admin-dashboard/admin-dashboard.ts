import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';

interface HomeChoice {
  label: string;
  route: string;
  icon: string;
}

/**
 * An administrator is let into both homepages, so their own one only asks which of the two to open; the
 * administration pages themselves are in the navigation bar.
 */
@Component({
  selector: 'app-admin-dashboard',
  imports: [RouterLink, MatIcon, TranslatePipe],
  templateUrl: './admin-dashboard.html',
  styleUrl: './admin-dashboard.scss'
})
export class AdminDashboard {
  protected readonly choices: readonly HomeChoice[] = [
    { label: 'Go to student homepage', route: '/home/student', icon: 'school' },
    { label: 'Go to teacher homepage', route: '/home/teacher', icon: 'co_present' }
  ];
}
