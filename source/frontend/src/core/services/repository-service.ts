import { Injectable } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { Instant } from '@js-joda/core';
import { BackendServiceBase } from './backend-service-base';
import { InstantSchema } from '../util/zod-schemas';

export type ExtendResult = { deleteOn: Instant } | 'not-found' | null;
export type DeleteResult = 'deleted' | 'not-found' | null;

/** The teacher's repositories and the deletion clock of the starter repositories among them. */
@Injectable({
  providedIn: 'root'
})
export class RepositoryService extends BackendServiceBase {
  protected override get controller(): string {
    return 'my-repos';
  }

  /** Null when the backend or Forgejo could not answer. */
  public async getMine(): Promise<OwnedRepository[] | null> {
    try {
      const response = await firstValueFrom(this.http.get<unknown>(this.buildUrl(null)));

      return ownedRepositoryZod.array().parse(response);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return null;
      }
      throw error;
    }
  }

  /** Keeps a starter for another year; 'not-found' when it is no starter of the caller's (any more). */
  public async extend(owner: string, name: string): Promise<ExtendResult> {
    const action = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}/extend`;
    try {
      const response = await firstValueFrom(this.http.post<unknown>(this.buildUrl(action), null));

      return extendedZod.parse(response);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return error.status === 404 ? 'not-found' : null;
      }
      throw error;
    }
  }

  /** Deletes the repository in Forgejo right away; 'not-found' when the caller may not (any more). */
  public async delete(owner: string, name: string): Promise<DeleteResult> {
    const action = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
    try {
      await firstValueFrom(this.http.delete(this.buildUrl(action)));

      return 'deleted';
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return error.status === 404 ? 'not-found' : null;
      }
      throw error;
    }
  }
}

const starterAssignmentZod = z.object({
  id: z.number(),
  title: z.string(),
  courseId: z.number(),
  courseTitle: z.string(),
  courseIconSeed: z.string().nullable()
});
export type StarterAssignment = z.infer<typeof starterAssignmentZod>;

const starterRetentionZod = z.object({
  lastUsedAt: InstantSchema.nullable(),
  deleteOn: InstantSchema,
  isExtended: z.boolean(),
  assignments: starterAssignmentZod.array()
});
export type StarterRetention = z.infer<typeof starterRetentionZod>;

const ownedRepositoryZod = z.object({
  owner: z.string(),
  name: z.string(),
  fullName: z.string(),
  htmlUrl: z.string(),
  isPrivate: z.boolean(),
  isOwnedByMe: z.boolean(),
  forkCount: z.number(),
  starter: starterRetentionZod.nullable()
});
export type OwnedRepository = z.infer<typeof ownedRepositoryZod>;

const extendedZod = z.object({
  deleteOn: InstantSchema
});
