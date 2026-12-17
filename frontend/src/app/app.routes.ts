import { Routes } from '@angular/router';
import { roleGuard } from './core/auth.guard';
import { LoginComponent } from './pages/login.component';
import { StudentPortalComponent } from './pages/student-portal.component';
import { OperatorPortalComponent } from './pages/operator-portal.component';
import { AdminPortalComponent } from './pages/admin-portal.component';

export const routes: Routes = [
  { path: '', component: LoginComponent },
  { path: 'login', component: LoginComponent },
  { path: 'notices', component: LoginComponent },
  { path: 'student', component: StudentPortalComponent, canActivate: [roleGuard('student', 'admin')] },
  { path: 'operator', component: OperatorPortalComponent, canActivate: [roleGuard('operator', 'admin')] },
  { path: 'admin', component: AdminPortalComponent, canActivate: [roleGuard('admin')] },
  { path: '**', redirectTo: '' },
];
