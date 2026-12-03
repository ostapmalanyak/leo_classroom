import { HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { InstantSchema } from '../util/zod-schemas';
import { BackendServiceBase } from './backend-service-base';

const participantSchema = z.object({
  studentId: z.number().int().positive(),
  studentNumber: z.string().min(1),
  firstName: z.string(),
  lastName: z.string(),
  class: z.string().nullable(),
  thumbsUpCount: z.number().int().nonnegative(),
  thumbsDownCount: z.number().int().nonnegative(),
  remark: z.string().nullable()
});

const lessonSchema = z.object({
  id: z.number().int().positive(),
  courseId: z.number().int().positive(),
  title: z.string().min(1),
  heldAt: InstantSchema,
  notes: z.string().nullable(),
  participants: participantSchema.array()
});

export type LessonParticipant = z.infer<typeof participantSchema>;
export type CourseLesson = z.infer<typeof lessonSchema>;
export type LessonWriteResult<T> = { readonly kind: 'saved'; readonly value: T }
  | { readonly kind: 'forbidden' | 'not-found' | 'error' };

@Injectable({
  providedIn: 'root'
})
export class LessonManagerService extends BackendServiceBase {
  protected override get controller(): string {
    return 'courses';
  }

  public async getLessons(courseId: number): Promise<CourseLesson[] | null> {
    try {
      const response = await firstValueFrom(this.http.get<unknown>(this.lessonsUrl(courseId)));

      return lessonSchema.array().parse(response);
    } catch (error) {
      return this.mapReadError(error);
    }
  }

  public async getLessonParticipants(courseId: number, lessonId: number): Promise<LessonParticipant[] | null> {
    try {
      const response = await firstValueFrom(
        this.http.get<unknown>(this.lessonsUrl(courseId, `${lessonId}/participants`)));

      return participantSchema.array().parse(response);
    } catch (error) {
      return this.mapReadError(error);
    }
  }

  public async getParticipantTotals(courseId: number): Promise<LessonParticipant[] | null> {
    try {
      const response = await firstValueFrom(
        this.http.get<unknown>(this.lessonsUrl(courseId, 'participants')));

      return participantSchema.array().parse(response);
    } catch (error) {
      return this.mapReadError(error);
    }
  }

  public async createLesson(
    courseId: number,
    title: string,
    heldAt: string,
    notes: string | null
  ): Promise<LessonWriteResult<CourseLesson>> {
    try {
      const response = await firstValueFrom(this.http.post<unknown>(
        this.lessonsUrl(courseId),
        { title, heldAt, notes }
      ));

      return { kind: 'saved', value: lessonSchema.parse(response) };
    } catch (error) {
      return this.mapWriteError(error);
    }
  }

  public async updateLesson(
    courseId: number,
    lessonId: number,
    title: string,
    heldAt: string,
    notes: string | null
  ): Promise<LessonWriteResult<CourseLesson>> {
    try {
      const response = await firstValueFrom(this.http.put<unknown>(
        this.lessonsUrl(courseId, String(lessonId)),
        { title, heldAt, notes }
      ));

      return { kind: 'saved', value: lessonSchema.parse(response) };
    } catch (error) {
      return this.mapWriteError(error);
    }
  }

  public async saveParticipation(
    courseId: number,
    lessonId: number,
    participant: Pick<LessonParticipant, 'studentId' | 'thumbsUpCount' | 'thumbsDownCount' | 'remark'>
  ): Promise<LessonWriteResult<LessonParticipant>> {
    try {
      const response = await firstValueFrom(this.http.put<unknown>(
        this.lessonsUrl(courseId, `${lessonId}/students/${participant.studentId}`),
        {
          thumbsUpCount: participant.thumbsUpCount,
          thumbsDownCount: participant.thumbsDownCount,
          remark: participant.remark
        }
      ));

      return { kind: 'saved', value: participantSchema.parse(response) };
    } catch (error) {
      return this.mapWriteError(error);
    }
  }

  private lessonsUrl(courseId: number, action = ''): string {
    const suffix = action === '' ? '' : `/${action}`;

    return this.buildUrl(`${courseId}/lessons${suffix}`);
  }

  private mapReadError(error: unknown): null {
    if (error instanceof HttpErrorResponse) {
      return null;
    }
    throw error;
  }

  private mapWriteError<T>(error: unknown): LessonWriteResult<T> {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 403) {
        return { kind: 'forbidden' };
      }
      if (error.status === 404) {
        return { kind: 'not-found' };
      }

      return { kind: 'error' };
    }
    throw error;
  }
}
