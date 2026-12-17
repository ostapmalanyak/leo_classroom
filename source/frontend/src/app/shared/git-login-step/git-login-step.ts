import { Component, computed, DestroyRef, inject, input, OnDestroy, OnInit, signal } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { GitSetup, GitSetupService } from '../../../core/services/git-setup-service';
import { SnackbarService } from '../../../core/services/snackbar-service';
import { MeService } from '../../../core/services/me-service';
import { translate } from '../../../core/services/language-service';
import { TranslatePipe } from '../../../core/pipes/translate-pipe';
import { SteadyLabel } from '../steady-label/steady-label';

type Phase = 'authorized' | 'configured' | 'fresh' | 'loading';

/** The computer the commands are for. Linux and macOS use git-credential-oauth, Windows its own manager. */
type System = 'linux' | 'mac' | 'windows';

/** The package install differs per distribution; the git config only differs in where the keychain helper is. */
type Distro = 'fedora' | 'ubuntu' | 'arch';

const SYSTEMS: readonly { readonly id: System; readonly label: string }[] = [
  { id: 'linux', label: 'Linux' },
  { id: 'mac', label: 'macOS' },
  { id: 'windows', label: 'Windows' }
];

interface DistroSetup {
  readonly label: string;
  readonly install: readonly string[];
  readonly keychain: string;
}

const DISTROS: Record<Distro, DistroSetup> = {
  fedora: {
    label: 'Fedora',
    install: ['sudo dnf install git-credential-oauth git-credential-libsecret'],
    keychain: '/usr/libexec/git-core/git-credential-libsecret'
  },
  ubuntu: {
    label: 'Ubuntu / Debian',
    install: [
      'sudo apt install git-credential-oauth libsecret-1-0 libsecret-1-dev build-essential',
      'sudo make --directory=/usr/share/doc/git/contrib/credential/libsecret'
    ],
    keychain: '/usr/share/doc/git/contrib/credential/libsecret/git-credential-libsecret'
  },
  arch: {
    label: 'Arch',
    install: ['sudo pacman -S git-credential-oauth libsecret'],
    keychain: '/usr/lib/git-core/git-credential-libsecret'
  }
};

/**
 * Whether this browser runs on Windows. `userAgentData.platform` is the Chromium answer and survives user-agent
 * reduction; `navigator.platform` covers the rest ("Win32" on Windows).
 */
export function detectWindows(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const platform = uaData?.platform ?? navigator.platform;

  return /^win/i.test(platform) || /Windows/i.test(navigator.userAgent);
}

/** The system to show first: the one this browser runs on, Linux when it cannot tell. */
function detectSystem(): System {
  if (detectWindows()) {
    return 'windows';
  }

  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? 'mac' : 'linux';
}

/**
 * "First: log in to git once" — the step that makes git remember the Forgejo login.
 *
 * <para>
 * The same component serves students and teachers; only the wording of two lines differs. It owns its own
 * state, so a page that shows it never has to know about polling or the distro choice.
 * </para>
 * <para>
 * Instead of piping a downloaded script into a shell, the step copies the commands, and a disclosure shows
 * exactly what was copied. They are the whole setup, nothing hidden, and a student who would not pipe curl
 * into sh can still read and follow them. Since the page cannot see the user's computer, the step clears when
 * they say they ran it, and only a real git operation turns it into "Git login works".
 * </para>
 * <para>
 * It stays out of the way: a close button folds it into the one line that reopens it. It shows the commands for
 * the computer the browser runs on, and the reader can pick another, so every line it shows applies to them.
 * </para>
 */
@Component({
  selector: 'app-git-login-step',
  imports: [SteadyLabel, MatIcon, TranslatePipe],
  templateUrl: './git-login-step.html',
  styleUrl: './git-login-step.scss'
})
export class GitLoginStep implements OnInit, OnDestroy {
  /** Students are held back by this step; teachers only see a suggestion. */
  public readonly audience = input<'student' | 'teacher'>('student');

  /** The submissions page shows one muted line first and expands on demand. */
  public readonly collapsible = input(false);

  /** Only students may step past the login and type the password by hand. */
  public readonly allowSkip = input(false);

  /**
   * Assignment pages pass true: once the setup is known to be done there is nothing left to say, and the step
   * should not greet the student on every assignment. The account page keeps it, which is where it is looked for.
   */
  public readonly hideWhenDone = input(false);

  /** Fold away by itself after half a minute, so a visit never ends in a step nobody asked for. */
  public readonly autoClose = input(true);

  /**
   * Windows needs nothing set up (Git Credential Manager comes with Git for Windows), so on a Windows computer the
   * step stays away unless the page passes true: the settings page, where people look it up.
   */
  public readonly windowsToo = input(false);

  /** When true, clicking × hides the step permanently across all assignments (Settings passes false). */
  public readonly persistDismiss = input(true);

  private readonly service = inject(GitSetupService);

  /**
   * Accounts named in the backend's `Ui:AlwaysShow` see this step even after it is done, and it never folds
   * away on its own: they are the ones who have to look at it more than once.
   */
  private readonly me = inject(MeService);
  protected readonly fullView = computed(() => this.me.fullView());
  private readonly snackbar = inject(SnackbarService);
  private readonly destroyRef = inject(DestroyRef);

  /** Asked once, at construction: a Windows computer is ready without any step (see windowsToo). */
  protected readonly windowsDevice = detectWindows();

  protected readonly setup = signal<GitSetup | null>(null);
  protected readonly skipped = signal(false);
  protected readonly expanded = signal(false);
  protected readonly dismissed = signal(false);
  protected readonly permanentlyDismissed = signal(GitLoginStep.readDismissed());
  protected readonly isDismissed = computed(() =>
    this.dismissed() || (this.persistDismiss() && this.permanentlyDismissed()));
  protected readonly stillAsked = signal(false);
  protected readonly copied = signal(false);
  /** The commands are one click away, not on screen: the step is one button until someone wants to read them. */
  protected readonly showCommands = signal(false);

  protected readonly system = signal<System>(detectSystem());
  protected readonly systems = SYSTEMS;

  /** Fedora first: the school's machines run it, and the first tab is the one nobody has to click. */
  protected readonly distro = signal<Distro>('fedora');
  protected readonly distros = Object.entries(DISTROS).map(([id, entry]) => ({ id: id as Distro, ...entry }));

  private timer: ReturnType<typeof setTimeout> | null = null;
  private autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private autoCloseStarted = false;
  private static readonly POLL_MS = 3000;
  private static readonly AUTO_CLOSE_MS = 30_000;
  private static readonly DISMISSED_KEY = 'leo-git-login-step-dismissed';

  private static readDismissed(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(GitLoginStep.DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  /**
   * True once the step stops holding the next one back: the user confirmed the commands ran, the backend has
   * confirmed a git operation, or the student chose to type the password by hand for this visit.
   */
  public readonly ready = computed(() => {
    const setup = this.setup();

    return this.windowsDevice || this.skipped() || this.isDismissed() ||
      (setup !== null && (setup.configured || setup.authorized));
  });

  /** True only when the backend confirmed it; skipping deliberately does not claim this. */
  public readonly authorized = computed(() => this.setup()?.authorized === true);

  /** The setup is done, by the user's word or by proof: nothing left for an assignment page to show. */
  public readonly settled = computed(() => {
    const setup = this.setup();

    return setup !== null && (setup.configured || setup.authorized);
  });

  /**
   * True once the first answer came back, even a failed one; a page can wait for it so the step never
   * pushes content down.
   */
  public readonly decided = signal(false);

  protected readonly phase = computed<Phase>(() => {
    const setup = this.setup();
    if (setup === null) {
      return 'loading';
    }

    if (this.fullView()) {
      // Nobody has to be told "git login works" twice; this account wants the commands back.
      return setup.configured ? 'configured' : 'fresh';
    }

    return setup.authorized ? 'authorized' : setup.configured ? 'configured' : 'fresh';
  });

  /** The install line(s): per distribution on Linux, Homebrew on macOS, nothing on Windows. */
  protected readonly installCommand = computed(() => {
    switch (this.system()) {
      case 'linux':
        return DISTROS[this.distro()].install.join('\n');
      case 'mac':
        return 'brew install git-credential-oauth';
      default:
        return '';
    }
  });

  /** The five git config lines that point git-credential-oauth at this Forgejo. */
  protected readonly configCommand = computed(() => {
    const setup = this.setup();
    if (setup === null) {
      return '';
    }

    // Git for Windows ships Git Credential Manager; this one line, the same in PowerShell, Command Prompt and Git
    // Bash, only makes sure git uses it.
    if (this.system() === 'windows') {
      return 'git config --global credential.helper manager';
    }

    // The host is written out in every line instead of a shell variable: `H=...` is a shell assignment and
    // fish rejects it. A literal works in bash, zsh, fish and sh alike.
    const key = `credential.${setup.host}`;
    const keychain = this.system() === 'mac' ? 'osxkeychain' : DISTROS[this.distro()].keychain;

    return [
      `git config --global ${key}.oauthClientId ${setup.clientId}`,
      `git config --global ${key}.oauthAuthURL /login/oauth/authorize`,
      `git config --global ${key}.oauthTokenURL /login/oauth/access_token`,
      `git config --global --add ${key}.helper ${keychain}`,
      `git config --global --add ${key}.helper oauth`
    ].join('\n');
  });

  /** What the copy button copies: both blocks, so one paste is enough. */
  protected readonly command = computed(() =>
    [this.installCommand(), this.configCommand()].filter(part => part !== '').join('\n'));

  /**
   * Forgets the saved login. Windows: `cmdkey`, which Git Bash would mangle (it rewrites the `/delete` switch
   * into a path), so the label names PowerShell and Command Prompt. Elsewhere `printf`, which fish has too.
   */
  protected readonly rejectCommand = computed(() => {
    const host = this.setup()?.host ?? '';

    return this.system() === 'windows'
      ? `cmdkey /delete:git:https://${host}`
      : `printf 'protocol=https\\nhost=${host}\\n' | git credential reject`;
  });

  /** What the commands do on the chosen system, in one sentence. */
  protected readonly runNote = computed(() => translate({
    linux: 'Installs git-credential-oauth and connects git to Forgejo.',
    mac: 'Needs Homebrew. Installs git-credential-oauth and connects git to Forgejo.',
    windows: 'Git for Windows already includes Git Credential Manager; this makes sure git uses it.'
  }[this.system()]));

  /** The terminals the commands run in as they are. */
  protected readonly shells = computed(() => translate(this.system() === 'windows'
    ? 'Works in PowerShell, Command Prompt and Git Bash.'
    : 'Works in bash, zsh and fish.'));

  protected readonly mutedLine = computed(() => translate(this.audience() === 'teacher'
    ? 'Cloning student repos? Log in to git once.'
    : 'Git still asks for your password? Fix it once.'));

  public constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopPolling();
      this.clearAutoClose();
    });
  }

  public ngOnInit(): void {
    void this.load();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  public ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.stopPolling();
  }

  protected expand(): void {
    this.dismissed.set(false);
    this.expanded.set(true);
    this.restartAutoClose();
  }

  /** Clicking × hides the step permanently on all assignments (still stays visible in Settings). */
  protected dismiss(): void {
    this.dismissed.set(true);
    this.showCommands.set(false);
    if (this.persistDismiss()) {
      this.permanentlyDismissed.set(true);
      try {
        localStorage.setItem(GitLoginStep.DISMISSED_KEY, '1');
      } catch {
        // ignore storage errors
      }
    }
  }

  protected selectSystem(system: System): void {
    this.system.set(system);
    this.restartAutoClose();
  }

  protected selectDistro(distro: Distro): void {
    this.distro.set(distro);
    this.restartAutoClose();
  }

  protected toggleCommands(): void {
    this.restartAutoClose();
    this.showCommands.update((open) => !open);
  }

  protected toggleStillAsked(): void {
    this.stillAsked.update((open) => !open);
    this.restartAutoClose();
  }

  protected skip(): void {
    // For this visit only: nothing is written anywhere, which is the point.
    this.skipped.set(true);
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.command());
      this.copied.set(true);
      this.restartAutoClose();
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.snackbar.show('Could not copy the commands');
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.stopPolling();
    } else {
      void this.load();
    }
  };

  private async load(): Promise<void> {
    const setup = await this.service.get();
    this.setup.set(setup);
    this.decided.set(true);

    // One full half-minute from the first answer, not from every poll: the clock restarts on interaction only.
    if (!this.autoCloseStarted && setup !== null) {
      this.autoCloseStarted = true;
      this.restartAutoClose();
    }

    // Keep asking until the backend confirms it. A null answer is a transient failure (a restart, a dropped
    // connection), not a reason to leave the page without a step.
    if (setup?.authorized === true) {
      this.stopPolling();
    } else {
      this.schedulePoll();
    }
  }

  private schedulePoll(): void {
    this.stopPolling();
    if (document.hidden) {
      return;
    }
    this.timer = setTimeout(() => void this.poll(), GitLoginStep.POLL_MS);
  }

  private async poll(): Promise<void> {
    this.timer = null;
    const setup = await this.service.get(true);
    this.setup.set(setup);

    if (setup?.authorized !== true) {
      this.schedulePoll();
    }
  }

  /** The step is not a dialog: after half a minute it folds into the line that reopens it. */
  private restartAutoClose(): void {
    this.clearAutoClose();
    if (!this.autoClose() || this.windowsDevice || this.fullView()) {
      return;
    }

    this.autoCloseTimer = setTimeout(() => {
      this.autoCloseTimer = null;
      if (!this.isDismissed() && this.phase() !== 'authorized') {
        this.dismissed.set(true);
        this.showCommands.set(false);
      }
    }, GitLoginStep.AUTO_CLOSE_MS);
  }

  private clearAutoClose(): void {
    if (this.autoCloseTimer !== null) {
      clearTimeout(this.autoCloseTimer);
      this.autoCloseTimer = null;
    }
  }

  private stopPolling(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
