import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { BackendServiceBase } from './backend-service-base';
import { InstantSchema } from '../util/zod-schemas';

const syncOutcomeZod = z.object({
  created: z.int().nonnegative(),
  updated: z.int().nonnegative(),
  softDeleted: z.int().nonnegative(),
  reactivated: z.int().nonnegative(),
  destructivePassSkipped: z.boolean(),
  ldapExitCode: z.int().nullable().optional(),
  ldapResultCode: z.int().nullable().optional(),
  ldapError: z.string().nullable().optional()
});
export type LdapSyncOutcome = z.infer<typeof syncOutcomeZod>;

const syncStatusZod = z.object({
  isRunning: z.boolean(),
  startedAt: InstantSchema.nullable(),
  completedAt: InstantSchema.nullable(),
  nextScheduledAt: InstantSchema,
  loadedCount: z.int().nonnegative(),
  totalCount: z.int().nonnegative(),
  lastOutcome: syncOutcomeZod.nullable()
});
export type LdapSyncStatus = z.infer<typeof syncStatusZod>;

@Injectable({
  providedIn: 'root'
})
export class LdapSyncService extends BackendServiceBase {
  protected override get controller(): string {
    return 'admin/ldap-sync';
  }

  public async getStatus(): Promise<LdapSyncStatus | null> {
    try {
      const response = await firstValueFrom(this.http.get<unknown>(this.buildUrl('status')));

      return syncStatusZod.parse(response);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return null;
      }
      throw error;
    }
  }

  public async reset(): Promise<LdapSyncStatus | null> {
    try {
      const response = await firstValueFrom(this.http.post<unknown>(this.buildUrl('reset'), null));

      return syncStatusZod.parse(response);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return null;
      }
      throw error;
    }
  }

  public async run(): Promise<LdapSyncOutcome | null> {
    try {
      const response = await firstValueFrom(this.http.post<unknown>(this.buildUrl(''), null));

      return syncOutcomeZod.parse(response);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return null;
      }
      throw error;
    }
  }
}
