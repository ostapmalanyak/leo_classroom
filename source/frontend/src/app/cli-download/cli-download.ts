import { Component } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '../../core/pipes/translate-pipe';
import { SteadyLabel } from '../shared/steady-label/steady-label';

interface CliBinary {
  platform: string;
  rid: string;
  file: string;
}

@Component({
  selector: 'app-cli-download',
  imports: [SteadyLabel, MatCardModule, MatButton, MatIcon, TranslatePipe],
  templateUrl: './cli-download.html',
  styleUrl: './cli-download.scss'
})
export class CliDownload {
  // The binaries are produced by the per-RID publish step and served from /downloads/cli.
  protected readonly binaries: readonly CliBinary[] = [
    { platform: 'Windows (x64)', rid: 'win-x64', file: '/downloads/cli/win-x64/leoclassroom.exe' },
    { platform: 'Linux (x64)', rid: 'linux-x64', file: '/downloads/cli/linux-x64/leoclassroom' }
  ];
}
