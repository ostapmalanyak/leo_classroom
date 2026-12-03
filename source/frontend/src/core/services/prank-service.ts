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
}
