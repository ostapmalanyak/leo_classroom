import { Routes } from '@angular/router';
import { AssignmentEdit } from './assignment-edit/assignment-edit';
import { AssignmentStudents } from './assignment-students/assignment-students';
import { AssignmentAnalytics } from './assignment-analytics/assignment-analytics';
import { AssignmentDownload } from './assignment-download/assignment-download';
import { StudentAssignments } from '../student/student-assignments/student-assignments';
import { StudentAssignmentDetail } from '../student/assignment-detail/assignment-detail';
import { CourseAssignments } from '../student/course-assignments/course-assignments';
import { authGuard } from '../../core/auth/auth-guard';
import { Role } from '../../core/auth/roles';
import { MyCourses } from '../my-courses/my-courses';
import { AssignmentOverview } from './assignment-overview/assignment-overview';

export const assignmentRoutes: Routes = [
  {
    path: 'assignments',
    component: AssignmentOverview,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'courses/:courseId/assignments',
    pathMatch: 'full',
    redirectTo: '/my-assignments/course/:courseId'
  },
  {
    path: 'courses/:courseId/assignments/new',
    component: AssignmentEdit,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'assignments/:id/edit',
    component: AssignmentEdit,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'assignments/:id/students',
    component: AssignmentStudents,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'assignments/:id/acceptances/:acceptanceId/analytics',
    component: AssignmentAnalytics,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'assignments/:id/download',
    component: AssignmentDownload,
    canActivate: [authGuard],
    data: { role: Role.Teacher }
  },
  {
    path: 'my-courses',
    component: MyCourses,
    canActivate: [authGuard]
  },
  { path: 'my-assignments', component: StudentAssignments, canActivate: [authGuard] },
  { path: 'my-assignments/course/:courseId', component: CourseAssignments, canActivate: [authGuard] },
  { path: 'my-assignments/:id/commits', component: AssignmentAnalytics, canActivate: [authGuard] },
  { path: 'my-assignments/:id', component: StudentAssignmentDetail, canActivate: [authGuard] }
];
